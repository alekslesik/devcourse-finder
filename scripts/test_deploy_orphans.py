"""Exercise an old Compose deployment command after a worker has been added."""
import json
import os
import pathlib
import subprocess
import tempfile
import unittest
import uuid

ROOT = pathlib.Path(__file__).resolve().parents[1]


class DeploymentPolicyTests(unittest.TestCase):
    def test_current_script_and_legacy_ssh_command_remove_orphans(self):
        script = (ROOT / "scripts/deploy-release.sh").read_text()
        workflow = (ROOT / ".github/workflows/deploy-release.yml").read_text()
        self.assertIn("up --build -d --remove-orphans --wait", script)
        # The selected tag supplies the deployment script. Fixing only that
        # script would not fix old immutable tags: the SSH launcher must set it.
        self.assertIn('"$target" "env COMPOSE_REMOVE_ORPHANS=1 bash -s --', workflow)

    def test_frontend_only_checks_runtime_files_and_limits_compose(self):
        script = (ROOT / "scripts/deploy-release.sh").read_text()
        start = script.index('if [[ ${4:-} == frontend-only ]]')
        block = script[start:script.index('timeout --kill-after=2s', start)]
        with tempfile.TemporaryDirectory() as tmp:
            base = pathlib.Path(tmp)
            for name in ("old", "new"):
                root = base / name
                root.mkdir()
                for path in ("backend", "data"):
                    (root / path).mkdir()
                for path in ("compose.yaml", "compose.production.yaml", "compose.account-actions.yaml", ".release-commit"):
                    (root / path).touch()
            (base / "current").symlink_to(base / "old")
            setup = """
set -eu
base=$PWD
previous=$base/old
release=$base/new
tag=test
compose=(record_command)
record_command() { echo "$COMPOSE_REMOVE_ORPHANS $*"; }
"""
            def run():
                return subprocess.run(["bash", "-c", setup + block, "deploy", "a", "b", "c", "frontend-only"],
                                      cwd=tmp, capture_output=True, text=True)
            result = run()
            self.assertEqual(result.returncode, 0, result.stderr)
            self.assertEqual(result.stdout.splitlines()[-1], "0 up --no-deps --build -d --wait --wait-timeout 180 frontend")
            for path in ("backend/change", "data/change", "compose.yaml", "compose.production.yaml", "compose.account-actions.yaml"):
                changed = base / "new" / path
                changed.write_text("changed")
                result = run()
                self.assertNotEqual(result.returncode, 0)
                self.assertNotIn(" up ", result.stdout)
                changed.write_text("") if changed.suffix == ".yaml" else changed.unlink()

    @unittest.skipUnless(os.environ.get("RUN_DOCKER_DEPLOY_TESTS") == "1", "requires isolated Docker fixtures")
    def test_legacy_command_removes_worker_and_preserves_application_volume(self):
        project = "devcourse-rollback-test-" + uuid.uuid4().hex[:12]
        image = os.environ.get("DEPLOY_TEST_IMAGE", "postgres:17-alpine")
        # No production configuration, daemon restart, or production volume is
        # used. Compose labels scope orphan removal to this unique test project.
        app = {"image": image, "entrypoint": ["sleep", "600"], "volumes": ["persistent:/data"]}
        older = {"services": {"app": app}, "volumes": {"persistent": {}}}
        newer = {"services": {"app": app, "catalog-updater": {
            "image": image, "entrypoint": ["sleep", "600"], "restart": "unless-stopped",
        }}, "volumes": {"persistent": {}}}
        settings = os.environ.copy()
        settings["COMPOSE_REMOVE_ORPHANS"] = "1"
        settings.pop("COMPOSE_IGNORE_ORPHANS", None)
        with tempfile.TemporaryDirectory() as directory:
            old_file = pathlib.Path(directory) / "old.json"
            new_file = pathlib.Path(directory) / "new.json"
            old_file.write_text(json.dumps(older))
            new_file.write_text(json.dumps(newer))
            prefix = ["docker", "compose", "--project-name", project]

            def run(args):
                return subprocess.run(args, env=settings, check=True, capture_output=True, text=True, timeout=90).stdout.strip()

            try:
                run(prefix + ["-f", str(new_file), "up", "-d"])
                worker = run(prefix + ["-f", str(new_file), "ps", "-q", "catalog-updater"])
                self.assertTrue(worker)
                run(prefix + ["-f", str(new_file), "exec", "-T", "app", "sh", "-c", "echo retained > /data/marker"])
                # This deliberately uses the old script's up command, without
                # --remove-orphans. The SSH launcher's environment fixes it.
                run(prefix + ["-f", str(old_file), "up", "--build", "-d", "--wait", "--wait-timeout", "30"])
                remaining = run(["docker", "ps", "-aq", "--filter", "label=com.docker.compose.project=" + project])
                self.assertNotIn(worker, remaining.splitlines())
                self.assertEqual(len(remaining.splitlines()), 1)
                self.assertEqual(run(prefix + ["-f", str(old_file), "exec", "-T", "app", "cat", "/data/marker"]), "retained")
            finally:
                run(prefix + ["-f", str(new_file), "down", "--volumes", "--remove-orphans"])


class PhysicalBackupTests(unittest.TestCase):
    def test_requires_wal_and_complete_archive_before_start(self):
        import io
        import tarfile
        script = (ROOT / 'scripts/deploy-release.sh').read_text()
        start = script.index('  if [[ ${4:-} == physical-backup')
        block = script[start:script.index('  echo "[STEP] Building', start)]
        setup = """
set -euo pipefail
base=$PWD
tag=test
stamp=test
old_compose=(fake-compose)
rotate_backups() { :; }
df() { printf 'header\\nfs 6000000 1000000 5000000\\n'; }
"""
        with tempfile.TemporaryDirectory() as tmp:
            root = pathlib.Path(tmp)
            (root / 'backups').mkdir()
            stub = root / 'fake-compose'
            stub.write_text('#!/bin/sh\ncat fixture.tar.gz\n')
            stub.chmod(0o700)
            source = root / 'fixture.tar.gz'
            for case in ('no-wal', 'truncated', 'complete'):
                with tarfile.open(source, 'w:gz') as archive:
                    names = ['backup_label', 'backup_manifest', 'PG_VERSION', 'global/pg_control']
                    if case != 'no-wal':
                        names.append('pg_wal/' + '0' * 24)
                    for name in names:
                        entry = tarfile.TarInfo(name)
                        entry.size = 2
                        archive.addfile(entry, io.BytesIO(b'17'))
                if case == 'truncated':
                    source.write_bytes(source.read_bytes()[:-12])
                result = subprocess.run(['bash', '-c', setup + block, 'deploy', 'a', 'b', 'c', 'physical-backup'],
                                        cwd=tmp, capture_output=True, text=True,
                                        env=dict(os.environ, PATH=tmp + ':' + os.environ['PATH']))
                self.assertEqual(result.returncode == 0, case == 'complete', result.stderr)
                self.assertEqual(len(list((root / 'backups').glob('*.tar.gz'))), int(case == 'complete'))


class BackupRetentionTests(unittest.TestCase):
    def test_only_completed_release_snapshots_share_the_seven_slots(self):
        with tempfile.TemporaryDirectory() as tmp:
            root = pathlib.Path(tmp)
            for i in range(10):
                ext = "dump" if i % 2 else "pg17.tar.gz"
                item = root / f"before-v0.1.{i}-2026010{1+i//2}T0{i}0000Z-12.{ext}"
                item.write_bytes(b"PGDMP" if i % 2 else bytes([31, 139]))
            completed = sorted(root.iterdir())
            for name in ("before-restore-20260210.dump", "daily.dump", "devcourse-20260101T000000Z.dump",
                         "before-v1.2.3-20260301T000000Z-10.dump.partial"):
                (root / name).write_bytes(b"PGDMP")
            (root / "before-v1.2.4-20260301T000000Z-12.dump").touch()
            (root / "before-v1.2.5-20260301T000000Z-13.dump").symlink_to(completed[-1])
            expected = set(root.iterdir()) - set(completed[:3])
            for _ in range(2):
                subprocess.run(["python3", str(ROOT / "scripts/rotate-release-backups.py"), tmp], check=True)
                self.assertEqual(set(root.iterdir()), expected)


if __name__ == "__main__":
    unittest.main()
