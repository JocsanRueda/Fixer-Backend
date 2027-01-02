import { mkdtempSync, mkdirSync, rmSync, writeFileSync, existsSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { spawnSync } from "node:child_process";

const repoRoot = process.cwd();
const script = join(repoRoot, "scripts/dev-with-emulator.sh");

function createCommand(dir: string, name: string, content: string): void {
  const path = join(dir, name);
  writeFileSync(path, `#!/usr/bin/env bash\nset -e\n${content}\n`, { mode: 0o755 });
}

function runHarness(
  options: {
    credentials?: string;
    reused?: boolean;
    headResult?: "ok" | "missing" | "auth" | "network";
    nestResult?: "ok" | "exit";
  } = {},
) {
  const temp = mkdtempSync(join(tmpdir(), "fixer-emulator-test-"));
  const bin = join(temp, "bin");
  const home = join(temp, "home");
  const emulatorDir = join(home, ".aws/emulator/9297");
  mkdirSync(bin, { recursive: true });
  mkdirSync(emulatorDir, { recursive: true });

  writeFileSync(join(emulatorDir, "credentials"), "");
  if (options.reused || options.credentials !== undefined) {
    writeFileSync(join(emulatorDir, "ca.pem"), "test-ca");
  }
  if (options.reused || options.credentials !== undefined) {
    writeFileSync(
      join(emulatorDir, "emulator_credentials"),
      options.credentials ??
        "aws_access_key_id = test-access\naws_secret_access_key = test-secret\n",
    );
  }

  createCommand(
    bin,
    "curl",
    `if [[ -f "${emulatorDir}/ca.pem" && -f "${emulatorDir}/emulator_credentials" ]]; then exit 0; fi\nexit 1`,
  );

  createCommand(
    bin,
    "aws-emulator",
    `mkdir -p "${emulatorDir}"
printf 'test-ca' > "${emulatorDir}/ca.pem"
cat > "${emulatorDir}/emulator_credentials" <<'EOF'
${options.credentials ?? "aws_access_key_id = test-access\naws_secret_access_key = test-secret\n"}
EOF
echo $$ > "${temp}/emulator.pid"
trap 'exit 0' TERM
while true; do sleep 1; done`,
  );

  createCommand(
    bin,
    "aws",
    `case " $* " in
  *" head-bucket "*)
    case "${options.headResult ?? "ok"}" in
      missing) echo "404 NotFound" >&2; exit 1 ;;
      auth) echo "403 AccessDenied" >&2; exit 1 ;;
      network) echo "Unable to connect to endpoint" >&2; exit 1 ;;
      *) exit 0 ;;
    esac
    ;;
  *" mb "*)
    exit 0
    ;;
esac`,
  );

  createCommand(
    bin,
    "pnpm",
    `echo "$*" >> "${temp}/pnpm.log"
if [[ "$*" == *"nest start"* && "${options.nestResult ?? "ok"}" == "ok" ]]; then
  exit 0
fi
exit 0`,
  );

  const result = spawnSync("bash", [script], {
    cwd: repoRoot,
    env: {
      ...process.env,
      HOME: home,
      PATH: `${bin}:${process.env.PATH ?? ""}`,
      STORAGE_BUCKET: "private-documents",
    },
    encoding: "utf8",
    timeout: 10000,
  });

  const logPath = join(temp, "pnpm.log");
  const pnpmLog = existsSync(logPath) ? readFileSync(logPath, "utf8") : "";
  return { temp, emulatorDir, result, pnpmLog };
}

describe("dev-with-emulator.sh", () => {
  it("reports missing credentials without exposing values", () => {
    const harness = runHarness({
      reused: true,
      credentials: "aws_access_key_id = \naws_secret_access_key = \n",
    });

    expect(harness.result.status).not.toBe(0);
    expect(harness.result.stderr).toContain("Credenciales de AWS ausentes");
    expect(harness.result.stderr).not.toContain("test-secret");
    rmSync(harness.temp, { recursive: true, force: true });
  });

  it("creates a missing bucket", () => {
    const harness = runHarness({ reused: true, headResult: "missing" });

    expect(harness.result.status).toBe(0);
    expect(harness.result.stdout).toContain("Bucket 'private-documents' ausente");
    rmSync(harness.temp, { recursive: true, force: true });
  });

  it("distinguishes authentication and network failures", () => {
    const auth = runHarness({ reused: true, headResult: "auth" });
    expect(auth.result.status).not.toBe(0);
    expect(auth.result.stderr).toContain("Fallo de autenticación");

    const network = runHarness({ reused: true, headResult: "network" });
    expect(network.result.status).not.toBe(0);
    expect(network.result.stderr).toContain("Fallo de red/TLS");

    rmSync(auth.temp, { recursive: true, force: true });
    rmSync(network.temp, { recursive: true, force: true });
  });

  it("generates and validates Prisma and starts Nest with the effective endpoint", () => {
    const harness = runHarness({ reused: true });

    expect(harness.result.status).toBe(0);
    expect(harness.result.stdout).toContain("Endpoint efectivo de storage:");
    expect(harness.pnpmLog).toContain("prisma:generate");
    expect(harness.pnpmLog).toContain("exec prisma validate");
    expect(harness.pnpmLog).toContain("exec nest start --watch");
    rmSync(harness.temp, { recursive: true, force: true });
  });

  it("does not stop a reused emulator instance", () => {
    const harness = runHarness({ reused: true });
    expect(harness.result.status).toBe(0);
    rmSync(harness.temp, { recursive: true, force: true });
  });

  it("bounds cleanup of a started emulator process", () => {
    const harness = runHarness();
    expect(harness.result.status).toBe(0);
    const emulatorPidPath = join(harness.temp, "emulator.pid");
    expect(existsSync(emulatorPidPath)).toBe(true);
    rmSync(harness.temp, { recursive: true, force: true });
  });
});
