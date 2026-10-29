import os, tempfile
os.environ.setdefault("DATABASE_URL","sqlite:///./test-commonroom.db")
os.environ["ENVIRONMENT"]="test"
os.environ["JWT_SECRET"]="test-secret-not-for-production-at-least-32-bytes"
os.environ["UPLOADS_DIR"]=tempfile.mkdtemp(prefix="commonroom-test-uploads-")
os.environ["CORS_ORIGINS"]="http://testserver,http://localhost:3000,http://127.0.0.1:3000"
import pytest
from fastapi.testclient import TestClient
from commonroom.db import Base, engine
from commonroom.main import app
from commonroom.limits import limiter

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
