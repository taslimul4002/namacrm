import { createInterface } from "node:readline";
import { getAuth } from "../src/lib/auth/server";
import { getAuthPool } from "../src/lib/postgres/auth-pool";

function ask(question: string): Promise<string> {
  const readline = createInterface({
    input: process.stdin,
    output: process.stdout,
  });
  return new Promise((resolve) => {
    readline.question(question, (answer) => {
      readline.close();
      resolve(answer.trim());
    });
  });
}

function askSecret(question: string): Promise<string> {
  if (!process.stdin.isTTY || !process.stdin.setRawMode) {
    throw new Error("Owner bootstrap requires an interactive terminal");
  }

  return new Promise((resolve, reject) => {
    let value = "";
    const onData = (chunk: Buffer) => {
      for (const char of chunk.toString("utf8")) {
        if (char === "\u0003") {
          process.stdin.off("data", onData);
          process.stdin.setRawMode(false);
          process.stdin.pause();
          reject(new Error("Owner bootstrap cancelled"));
          return;
        }
        if (char === "\r" || char === "\n") {
          process.stdout.write("\n");
          process.stdin.off("data", onData);
          process.stdin.setRawMode(false);
          process.stdin.pause();
          resolve(value);
          return;
        }
        if (char === "\u007f" || char === "\b") {
          value = value.slice(0, -1);
        } else if (char >= " ") {
          value += char;
        }
      }
    };

    process.stdout.write(question);
    process.stdin.setRawMode(true);
    process.stdin.resume();
    process.stdin.on("data", onData);
  });
}

async function main() {
  const email = (await ask("Owner email: ")).toLowerCase();
  const accountName = await ask("Account name: ");
  const password = await askSecret("Owner password (input hidden): ");

  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
    throw new Error("Enter a valid owner email address");
  }
  if (!accountName) throw new Error("Account name must not be blank");
  if (password.length < 8 || password.length > 128) {
    throw new Error("Password must contain 8 to 128 characters");
  }

  const pool = getAuthPool();
  await pool.query("SELECT app.begin_owner_bootstrap($1)", [email]);

  const result = await getAuth().api.signUpEmail({
    body: { email, name: accountName, password },
  });
  const userId = result.user?.id;
  if (!userId) throw new Error("Owner user creation returned no user");

  await pool.query("SELECT app.complete_owner_bootstrap($1, $2)", [
    userId,
    accountName,
  ]);

  console.log("Owner account created. Sign in through the application.");
}

main().catch((error: unknown) => {
  const message = error instanceof Error ? error.message : "Unknown bootstrap error";
  console.error(`Owner bootstrap failed: ${message}`);
  console.error(
    "The command fails closed after initialization starts. Inspect the database before attempting any manual recovery.",
  );
  process.exitCode = 1;
});
