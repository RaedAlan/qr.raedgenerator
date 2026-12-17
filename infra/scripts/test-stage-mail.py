from pathlib import Path
import runpy
import tempfile

update = runpy.run_path(str(Path(__file__).with_name("stage-mail.py")))["update"]
with tempfile.TemporaryDirectory() as tmp:
    path = Path(tmp) / "stage.env"
    original = "RESEND_API_KEY=placeholder\nINDEXABLE=false\nHTTPS_PORT=18443\n"
    path.write_text(original)
    path.chmod(0o600)
    for invalid in ["invalid", "re_" + "a" * 24 + "\nOTHER=x"]:
        try:
            update(path, invalid, lambda: None)
            raise AssertionError("accepted invalid key")
        except ValueError:
            assert path.read_text() == original

    calls = []
    def fail_once():
        calls.append(1)
        if len(calls) == 1:
            raise RuntimeError("simulated failure")

    try:
        update(path, "re_" + "a" * 24, fail_once)
    except RuntimeError:
        assert len(calls) == 2
        assert path.read_text() == original
    update(path, "re_" + "b" * 24, lambda: None)
    assert path.read_text() == original.replace("placeholder", "re_" + "b" * 24)
    assert path.stat().st_mode & 0o777 == 0o600
    print("Private config, validation and rollback passed")
