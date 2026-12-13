"""Gunicorn settings: save the databases to Supabase one last time when a worker stops."""


def worker_exit(server, worker):
    try:
        import app
        if app.CLOUD:
            app.CLOUD.shutdown()
    except Exception as exc:  # never block shutdown
        server.log.warning("Final save to Supabase failed: %s", exc)
