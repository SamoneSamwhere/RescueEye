"""The page waits for the next server pass instead of polling (detection_loop.next_after)."""
import asyncio

from services.detection import detection_loop


def setup_function():
    detection_loop.forget("f1")


def test_each_pass_is_numbered():
    detection_loop._publish("f1", {"detections": []})
    detection_loop._publish("f1", {"detections": [1]})
    assert detection_loop.latest("f1")["passSeq"] == 2


def test_a_newer_pass_already_there_is_returned_at_once():
    detection_loop._publish("f1", {"n": 1})
    result = asyncio.run(detection_loop.next_after("f1", 0, timeout=0.5))
    assert result["n"] == 1


def test_the_wait_ends_the_moment_a_pass_lands():
    async def scenario():
        detection_loop._publish("f1", {"n": 1})
        waiter = asyncio.create_task(detection_loop.next_after("f1", 1, timeout=2.0))
        await asyncio.sleep(0.05)
        assert not waiter.done()
        loop = asyncio.get_running_loop()
        started = loop.time()
        detection_loop._publish("f1", {"n": 2})
        result = await waiter
        return result, loop.time() - started

    result, waited = asyncio.run(scenario())
    assert result["n"] == 2 and result["passSeq"] == 2
    assert waited < 0.2


def test_no_new_pass_times_out_with_none():
    detection_loop._publish("f1", {"n": 1})
    assert asyncio.run(detection_loop.next_after("f1", 1, timeout=0.1)) is None
