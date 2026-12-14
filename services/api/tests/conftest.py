import os, secrets, tempfile
os.environ.setdefault("DATABASE_URL","sqlite:///./test-hearthroom.db")
os.environ["ENVIRONMENT"]="test"
# F-04: no committed signing secret, even a test-only one. Each pytest
# process mints its own fresh 64-hex-character JWT secret; tokens issued
# under one process never verify under another.
os.environ["JWT_SECRET"]=secrets.token_hex(32)
os.environ["UPLOADS_DIR"]=tempfile.mkdtemp(prefix="hearthroom-test-uploads-")
os.environ["CORS_ORIGINS"]="http://testserver,http://localhost:3000,http://127.0.0.1:3000"
import pytest
from fastapi.testclient import TestClient
from hearthroom.db import Base, engine
from hearthroom.main import app
from hearthroom.limits import limiter

@pytest.fixture(autouse=True)
def clean():
    limiter.reset()
    Base.metadata.drop_all(engine); Base.metadata.create_all(engine); yield

@pytest.fixture
def client():
    with TestClient(app) as c: yield c

def reg(c,email,name="User"):
    r=c.post("/auth/register",json={"email":email,"display_name":name,"password":"safe-password-123","accept_terms":True}); assert r.status_code==200,r.text; return r.json()
def auth(v): return {"Authorization":f"Bearer {v['access_token']}"}
