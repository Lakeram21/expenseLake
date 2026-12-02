import { chmod, readFile, writeFile } from "node:fs/promises";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const scriptDirectory = dirname(fileURLToPath(import.meta.url));
const repositoryRoot = resolve(scriptDirectory, "../..");
const workerDirectory = resolve(scriptDirectory, "..");
const appEnvironmentPath = resolve(repositoryRoot, ".env.local");
const workerEnvironmentPath = resolve(workerDirectory, ".dev.vars");

const appEnvironment = await readFile(appEnvironmentPath, "utf8").catch((error) => {
  if (error.code === "ENOENT") {
    throw new Error("The repository .env.local file was not found.");
  }
  throw error;
});
const match = appEnvironment.match(/^(?:export\s+)?FINNHUB_API_KEY\s*=\s*(.*)$/m);
if (!match) throw new Error("FINNHUB_API_KEY was not found in the repository .env.local file.");

let apiKey = match[1].trim();
if ((apiKey.startsWith('"') && apiKey.endsWith('"'))
  || (apiKey.startsWith("'") && apiKey.endsWith("'"))) {
  apiKey = apiKey.slice(1, -1);
}
if (!apiKey || /[\r\n]/.test(apiKey)) throw new Error("FINNHUB_API_KEY is empty or invalid.");

const existingEnvironment = await readFile(workerEnvironmentPath, "utf8").catch((error) => {
  if (error.code === "ENOENT") return "";
  throw error;
});
const retainedLines = existingEnvironment
  .split(/\r?\n/)
  .filter((line) => !/^\s*(?:export\s+)?FINNHUB_API_KEY\s*=/.test(line));
while (retainedLines.length > 0 && retainedLines.at(-1) === "") retainedLines.pop();
retainedLines.push(`FINNHUB_API_KEY=${apiKey}`);
await writeFile(workerEnvironmentPath, `${retainedLines.join("\n")}\n`, { mode: 0o600 });
await chmod(workerEnvironmentPath, 0o600);
console.log("Copied FINNHUB_API_KEY to ignored market-api/.dev.vars. The key was not displayed.");
