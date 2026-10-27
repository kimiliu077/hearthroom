FROM python:3.12.15-slim-trixie
WORKDIR /app
ENV PATH="/app/.venv/bin:$PATH" \
    PYTHONPATH="/app:/app/services/api"
COPY pyproject.toml uv.lock ./
RUN pip install --no-cache-dir uv==0.11.29 && uv sync --frozen --no-dev
COPY services services
COPY packages packages
COPY scripts scripts
COPY services/api/entrypoint.sh /app/entrypoint.sh
RUN useradd --create-home --uid 10001 appuser \
    && mkdir -p /app/uploads \
    && chown -R appuser:appuser /app \
    && chmod +x /app/entrypoint.sh
USER 10001:10001
ENTRYPOINT ["/app/entrypoint.sh"]
