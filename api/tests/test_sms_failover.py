"""Several SMS providers in a failover chain (services/response/sms_gateway.FailoverGateway)."""
import asyncio

from services.response import sms_gateway
from services.response.sms_gateway import FailoverGateway, SendResult


class Fake:
    def __init__(self, ok, pid="m1", state="DELIVERED", boom=False):
        self.ok, self.pid, self.state, self.boom, self.sent = ok, pid, state, boom, 0

    async def send(self, number, message):
        self.sent += 1
        if self.boom:
            raise RuntimeError("provider down")
        return SendResult(ok=self.ok, provider_id=self.pid if self.ok else None, error=None if self.ok else "no credit")

    async def delivery_state(self, provider_id):
        assert provider_id == self.pid
        return self.state


def test_the_next_provider_takes_over_when_one_is_out_of_credit():
    first, second = Fake(ok=False), Fake(ok=True, pid="tb-9")
    result = asyncio.run(FailoverGateway([("unisms", first), ("textbee", second)]).send("09171234567", "x"))
    assert result.ok and result.provider_id == "textbee:tb-9"
    assert (first.sent, second.sent) == (1, 1)


def test_a_crashing_provider_does_not_stop_the_next():
    result = asyncio.run(FailoverGateway([("unisms", Fake(ok=True, boom=True)),
                                          ("textbee", Fake(ok=True))]).send("09171234567", "x"))
    assert result.ok


def test_the_first_provider_is_used_while_it_works():
    first, second = Fake(ok=True), Fake(ok=True)
    asyncio.run(FailoverGateway([("unisms", first), ("textbee", second)]).send("09171234567", "x"))
    assert (first.sent, second.sent) == (1, 0)


def test_all_failing_reports_every_reason():
    result = asyncio.run(FailoverGateway([("unisms", Fake(ok=False)), ("textbee", Fake(ok=False))])
                         .send("09171234567", "x"))
    assert not result.ok and "unisms" in result.error and "textbee" in result.error


def test_delivery_is_checked_with_the_provider_that_sent_it():
    gw = FailoverGateway([("unisms", Fake(ok=True, pid="u1", state="FAILED")),
                          ("textbee", Fake(ok=True, pid="t1", state="DELIVERED"))])
    assert asyncio.run(gw.delivery_state("textbee:t1")) == "DELIVERED"
    assert asyncio.run(gw.delivery_state("unisms:u1")) == "FAILED"


def test_providers_without_credentials_are_skipped(monkeypatch):
    monkeypatch.setenv("SMS_PROVIDERS", "semaphore,unisms,textbee")
    monkeypatch.delenv("SEMAPHORE_API_KEY", raising=False)
    monkeypatch.setenv("UNISMS_API_KEY", "k")
    monkeypatch.setenv("UNISMS_SENDER_ID", "RESCUEEYE")
    monkeypatch.setenv("TEXTBEE_API_KEY", "k2")
    monkeypatch.setenv("TEXTBEE_DEVICE_ID", "d1")
    gw = sms_gateway.get_sms_gateway()
    assert isinstance(gw, FailoverGateway) and gw.providers == ["unisms", "textbee"]


def test_a_single_provider_setting_still_works(monkeypatch):
    monkeypatch.delenv("SMS_PROVIDERS", raising=False)
    monkeypatch.setenv("SMS_PROVIDER", "unisms")
    monkeypatch.setenv("UNISMS_API_KEY", "k")
    monkeypatch.setenv("UNISMS_SENDER_ID", "RESCUEEYE")
    assert isinstance(sms_gateway.get_sms_gateway(), sms_gateway.UniSmsGateway)
