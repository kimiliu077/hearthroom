from commonroom.config import settings
from commonroom.mailer import send_account_email


def test_account_email_keeps_token_out_of_http_query_and_referrer(monkeypatch):
    captured={}
    class FakeSMTP:
        def __init__(self,*args,**kwargs): pass
        def __enter__(self): return self
        def __exit__(self,*args): pass
        def starttls(self): pass
        def send_message(self,message): captured["body"]=message.get_content()
    monkeypatch.setattr(settings,"smtp_host","smtp.example.com")
    monkeypatch.setattr(settings,"smtp_from","CommonRoom <noreply@example.com>")
    monkeypatch.setattr(settings,"public_app_url","https://app.example.com")
    monkeypatch.setattr("commonroom.mailer.smtplib.SMTP",FakeSMTP)
    send_account_email("person@example.com","reset_password","secret-token")
    assert "#token=secret-token" in captured["body"]
    assert "?token=" not in captured["body"]
