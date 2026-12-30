import { spawn } from "node:child_process";

const npmCmd = process.platform === "win32" ? "npm.cmd" : "npm";

function run(command: string, args: string[], options: { env?: NodeJS.ProcessEnv } = {}) {
  return new Promise<void>((resolve, reject) => {
    const child = spawn(command, args, {
      stdio: "inherit",
      env: { ...process.env, ...options.env },
    });
    child.on("close", (code) => {
      if (code === 0) resolve();
      else reject(new Error(`${command} ${args.join(" ")} exited with ${code}`));
    });
  });
}

async function waitForOk(url: string, timeoutMs = 20000) {
  const start = Date.now();
  let lastError: unknown;
  while (Date.now() - start < timeoutMs) {
    try {
      const response = await fetch(url);
      if (response.ok) return;
      lastError = new Error(`Status ${response.status}`);
    } catch (err) {
      lastError = err;
    }
    await new Promise((resolve) => setTimeout(resolve, 250));
  }
  throw lastError ?? new Error(`Timed out waiting for ${url}`);
}

function spawnBackground(args: string[]) {
  return spawn(npmCmd, args, {
    stdio: "inherit",
    env: process.env,
  });
}

const servers = [
  { name: "node", script: "test:serve", url: "http://localhost:3100" },
  { name: "cloudflare", script: "test:serve:cloudflare", url: "http://localhost:3102" },
];

async function main() {
  await Promise.all(["build", "typecheck", "test:unit"].map((script) => run(npmCmd, ["run", script])));

  const background = ["test:mocks", ...servers.map((server) => server.script)].map((script) =>
    spawnBackground(["run", script]),
  );

  try {
    await Promise.all(
      ["http://localhost:3101", ...servers.map((server) => server.url)].map((url) =>
        waitForOk(`${url}/healthz`, 60000),
      ),
    );
    // Both hosts run the same suite, so they cannot drift apart.
    const results = await Promise.allSettled(
      servers.flatMap(({ name, url }) => {
        const env = { TEST_BASE_URL: url };
        return [
          run(npmCmd, ["run", "test:api"], { env }),
          run(npmCmd, ["run", "test:e2e", "--", "--output", `test-results/${name}`], { env }),
        ];
      }),
    );
    const failed = results.find((result) => result.status === "rejected");
    if (failed) throw failed.reason;
  } finally {
    background.forEach((child) => child.kill("SIGTERM"));
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
