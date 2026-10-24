FROM python:3.12-slim
WORKDIR /app
COPY pyproject.toml uv.lock ./
RUN pip install --no-cache-dir uv && uv sync --frozen --no-dev
COPY services services
COPY packages packages
CMD ["uv","run","uvicorn","commonroom.main:app","--app-dir","services/api","--host","0.0.0.0","--port","8000"]
