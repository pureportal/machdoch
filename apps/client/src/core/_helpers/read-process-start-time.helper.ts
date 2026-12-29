import { execFile } from "node:child_process";
import { readFile } from "node:fs/promises";
import { promisify } from "node:util";

const execFileAsync = promisify(execFile);
const PROCESS_QUERY_TIMEOUT_MS = 20_000;
const LINUX_CLOCK_TICKS_PER_SECOND = 100;
const LINUX_START_TIME_FIELD_AFTER_COMMAND = 19;

type ProcessStartTimes = Map<number, number>;

const runQuery = async (file: string, args: string[]): Promise<string> => {
  const { stdout } = await execFileAsync(file, args, {
    timeout: PROCESS_QUERY_TIMEOUT_MS,
    windowsHide: true,
  });
  return stdout.trim();
};

const parseProcessLines = (
  output: string,
  parseStartTime: (value: string) => number,
): ProcessStartTimes =>
  new Map(
    output
      .split(/\r?\n/u)
      .map((line) => line.trim().split(/\s+/u))
      .filter((fields) => fields.length === 2)
      .map(([pid, value]) => [Number(pid), parseStartTime(value!)]),
  );

const readWindowsProcessStartTimes = async (
  pids: number[],
): Promise<ProcessStartTimes> => {
  const output = await runQuery("powershell.exe", [
    "-NoLogo",
    "-NoProfile",
    "-NonInteractive",
    "-Command",
    `foreach ($id in ${pids.join(",")}) { try { "$id $([DateTimeOffset]::new([Diagnostics.Process]::GetProcessById($id).StartTime).ToUnixTimeMilliseconds())" } catch {} }; exit 0`,
  ]);
  return parseProcessLines(output, Number);
};

const readLinuxProcessStartTimes = async (
  pids: number[],
): Promise<ProcessStartTimes> => {
  const systemStat = await readFile("/proc/stat", "utf8");
  const bootSeconds = Number(/^btime (\d+)$/mu.exec(systemStat)?.[1]);
  const startTimes: ProcessStartTimes = new Map();
  await Promise.all(
    pids.map(async (pid) => {
      const processStat = await readFile(`/proc/${pid}/stat`, "utf8").catch(
        () => null,
      );
      if (processStat === null) return;
      const fieldsAfterCommand = processStat
        .slice(processStat.lastIndexOf(")") + 2)
        .split(" ");
      const startTicks = Number(
        fieldsAfterCommand[LINUX_START_TIME_FIELD_AFTER_COMMAND],
      );
      startTimes.set(
        pid,
        (bootSeconds + startTicks / LINUX_CLOCK_TICKS_PER_SECOND) * 1_000,
      );
    }),
  );
  return startTimes;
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

const readDarwinProcessStartTimes = async (
  pids: number[],
): Promise<ProcessStartTimes> => {
  const output = await runQuery("ps", [
    "-o",
    "pid=,etime=",
    "-p",
    pids.join(","),
  ]);
  return parseProcessLines(
    output,
    (elapsed) => Date.now() - parseElapsedSeconds(elapsed) * 1_000,
  );
};

/**
 * Returns the start times of running processes in epoch milliseconds. Leaves
 * out processes whose start time the platform cannot report.
 */
export const readProcessStartTimes = async (
  pids: readonly number[],
): Promise<ProcessStartTimes> => {
  const startTimes: ProcessStartTimes = new Map();
  if (pids.includes(process.pid)) {
    startTimes.set(process.pid, Date.now() - process.uptime() * 1_000);
  }

  const otherPids = [...new Set(pids)].filter((pid) => pid !== process.pid);
  const reader =
    process.platform === "win32"
      ? readWindowsProcessStartTimes
      : process.platform === "linux"
        ? readLinuxProcessStartTimes
        : process.platform === "darwin"
          ? readDarwinProcessStartTimes
          : null;
  if (!reader || otherPids.length === 0) {
    return startTimes;
  }

  const reported = await reader(otherPids).catch(
    (): ProcessStartTimes => new Map(),
  );
  for (const [pid, startedAt] of reported) {
    if (Number.isFinite(startedAt) && startedAt > 0) {
      startTimes.set(pid, startedAt);
    }
  }
  return startTimes;
};
