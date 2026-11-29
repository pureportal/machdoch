import { execFile } from "node:child_process";
import { readFile } from "node:fs/promises";
import { promisify } from "node:util";

const execFileAsync = promisify(execFile);
const PROCESS_QUERY_TIMEOUT_MS = 5_000;
const LINUX_CLOCK_TICKS_PER_SECOND = 100;
const LINUX_START_TIME_FIELD_AFTER_COMMAND = 19;

const runQuery = async (file: string, args: string[]): Promise<string> => {
  const { stdout } = await execFileAsync(file, args, {
    timeout: PROCESS_QUERY_TIMEOUT_MS,
    windowsHide: true,
  });
  return stdout.trim();
};

const readWindowsProcessStartTime = async (pid: number): Promise<number> => {
  return Number(
    await runQuery("powershell.exe", [
      "-NoLogo",
      "-NoProfile",
      "-NonInteractive",
      "-Command",
      `[DateTimeOffset]::new((Get-Process -Id ${pid} -ErrorAction Stop).StartTime).ToUnixTimeMilliseconds()`,
    ]),
  );
};

const readLinuxProcessStartTime = async (pid: number): Promise<number> => {
  const [processStat, systemStat] = await Promise.all([
    readFile(`/proc/${pid}/stat`, "utf8"),
    readFile("/proc/stat", "utf8"),
  ]);
  const fieldsAfterCommand = processStat
    .slice(processStat.lastIndexOf(")") + 2)
    .split(" ");
  const startTicks = Number(
    fieldsAfterCommand[LINUX_START_TIME_FIELD_AFTER_COMMAND],
  );
  const bootSeconds = Number(/^btime (\d+)$/mu.exec(systemStat)?.[1]);
  return (bootSeconds + startTicks / LINUX_CLOCK_TICKS_PER_SECOND) * 1_000;
};

const parseElapsedSeconds = (elapsed: string): number => {
  const [days, clock] = elapsed.includes("-")
    ? elapsed.split("-")
    : ["0", elapsed];
  const [seconds = 0, minutes = 0, hours = 0] = (clock ?? "")
    .split(":")
    .reverse()
    .map(Number);
  return ((Number(days) * 24 + hours) * 60 + minutes) * 60 + seconds;
};

const readDarwinProcessStartTime = async (pid: number): Promise<number> => {
  const elapsed = await runQuery("ps", ["-o", "etime=", "-p", String(pid)]);
  return Date.now() - parseElapsedSeconds(elapsed) * 1_000;
};

/**
 * Returns the start time of a running process in epoch milliseconds, or null
 * when the platform cannot report it.
 */
export const readProcessStartTime = async (
  pid: number,
): Promise<number | null> => {
  if (pid === process.pid) {
    return Date.now() - process.uptime() * 1_000;
  }

  const reader =
    process.platform === "win32"
      ? readWindowsProcessStartTime
      : process.platform === "linux"
        ? readLinuxProcessStartTime
        : process.platform === "darwin"
          ? readDarwinProcessStartTime
          : null;
  if (!reader) {
    return null;
  }

  try {
    const startedAt = await reader(pid);
    return Number.isFinite(startedAt) && startedAt > 0 ? startedAt : null;
  } catch {
    return null;
  }
};
