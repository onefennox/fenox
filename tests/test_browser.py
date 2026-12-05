import asyncio

from fenox.core.browser import Browser


def test_device_switch_restarts_stream_at_the_new_size(tmp_path):
    instance = Browser(tmp_path)
    calls = []

    async def fake_cmd(method, params=None, timeout=20.0):
        calls.append((method, params or {}))
        if method == "Runtime.evaluate":
            return {"result": {"result": {"value": "Mozilla/5.0 Desktop"}}}
        return {}

    instance._cmd = fake_cmd  # type: ignore[method-assign]
    instance._screencasting = True

    asyncio.run(instance.set_device("mobile"))

    metrics = next(params for method, params in calls if method == "Emulation.setDeviceMetricsOverride")
    touch = next(params for method, params in calls if method == "Emulation.setTouchEmulationEnabled")
    agent = next(params for method, params in calls if method == "Emulation.setUserAgentOverride")
    stream = [params for method, params in calls if method == "Page.startScreencast"][-1]

    assert instance.state.device == "mobile"
    assert (metrics["width"], metrics["height"], metrics["mobile"]) == (390, 844, True)
    assert touch == {"enabled": True, "maxTouchPoints": 5}
    assert "Mobile Safari" in agent["userAgent"]
    assert (stream["maxWidth"], stream["maxHeight"]) == (390, 844)
    assert any(method == "Page.stopScreencast" for method, _ in calls)

    calls.clear()
    asyncio.run(instance.set_device("desktop"))

    agent = next(params for method, params in calls if method == "Emulation.setUserAgentOverride")
    touch = next(params for method, params in calls if method == "Emulation.setTouchEmulationEnabled")
    assert agent["userAgent"] == "Mozilla/5.0 Desktop"
    assert touch["enabled"] is False


def test_mobile_input_uses_touch_not_mouse(tmp_path):
    instance = Browser(tmp_path)
    calls = []

    async def fake_cmd(method, params=None, timeout=20.0):
        calls.append((method, params or {}))
        return {}

    instance._cmd = fake_cmd  # type: ignore[method-assign]
    instance.state.device = "mobile"

    asyncio.run(instance.click(20, 30))

    assert [method for method, _ in calls] == [
        "Input.dispatchTouchEvent",
        "Input.dispatchTouchEvent",
    ]
    assert calls[0][1]["type"] == "touchStart"
    assert calls[1][1]["type"] == "touchEnd"

    calls.clear()
    asyncio.run(instance.scroll(20, 30, 120, 0))
    assert calls[0][0] == "Input.synthesizeScrollGesture"
    assert calls[0][1]["yDistance"] == -120
    assert calls[0][1]["gestureSourceType"] == "touch"

    calls.clear()
    instance.state.device = "desktop"
    asyncio.run(instance.click(20, 30))
    assert [method for method, _ in calls] == [
        "Input.dispatchMouseEvent",
        "Input.dispatchMouseEvent",
    ]
