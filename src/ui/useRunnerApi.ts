// Runner's own API, live: the checked jobs (`jobs.list`), the services (`services.list`), the runs
// (`runs.list`), the history (`history.list`), one run (`runs.get`) and its output (`runs.output`),
// the settings (`settings.get`) and the environment (`environment.get`), asked of Runner's scheduler through Pomade's broker and asked again
// whenever the scheduler announces a change (`jobs.changed`, `services.changed`, `runs.changed`,
// `settings.changed`) — on every change, and when it connects to Pomade, so a frame that found no
// scheduler catches up. The workspace's repos, from Pomade's git state (`git.read`), followed live.
// And Runner's own tab route, which Pomade sets when it opens or navigates the tab, and the tab
// records with Pomade when it navigates by itself.

import { useCallback, useEffect, useRef, useState } from "react";
import type { GitRepoState, JsonValue, ProjectRef } from "pomade-kit/protocol";
import { HostError, type HostClient } from "pomade-kit/sdk";

import { APP_ID } from "../app";
import {
  HISTORY_LIST_METHOD,
  isJobsSnapshot,
  JOBS_CHANGED_EVENT,
  JOBS_LIST_METHOD,
  RUN_GET_METHOD,
  SESSION_END_METHOD,
  RUN_OUTPUT_METHOD,
  RUNS_CHANGED_EVENT,
  RUNS_LIST_METHOD,
  SERVICES_CHANGED_EVENT,
  SERVICES_LIST_METHOD,
  ENVIRONMENT_GET_METHOD,
  SETTINGS_CHANGED_EVENT,
  SETTINGS_GET_METHOD,
} from "../integrations/runner-api";
import type { JobsSnapshot } from "../jobs/model";
import { isServicesReport, type ServicesReport } from "../keeper/model";
import { isHistoryPage, isRunOutput, isRunRecord, isRunsReport, isRunView, type HistoryPage, type RunOutput, type RunRecord, type RunsReport, type RunView } from "../scheduler/model";
import { isEnvironmentReport, type EnvironmentReport } from "../scheduler/environment";
import { isSettingsReport, type SettingsReport } from "../scheduler/settings";
import { useToast } from "./kit";

export type LiveState<T> =
  | { status: "loading" }
  /** The scheduler does not answer: not running, or not connected to Pomade. */
  | { status: "no-scheduler" }
  | { status: "failed"; message: string }
  | { status: "ready"; value: T };

export type JobsState = LiveState<JobsSnapshot>;

function useLive<T>(host: HostClient, method: string, event: string, guard: (value: unknown) => value is T, what: string, params: JsonValue = null): LiveState<T> {
  const [state, setState] = useState<LiveState<T>>({ status: "loading" });
  const asking = JSON.stringify(params);

  useEffect(() => {
    let live = true;
    let asked = 0;
    const load = (): void => {
      const call = ++asked;
      host.apps.call(APP_ID, method, JSON.parse(asking) as JsonValue).then(
        (value) => {
          if (!live || call !== asked) return;
          setState(guard(value) ? { status: "ready", value } : { status: "failed", message: `the scheduler answered something that is not ${what}` });
        },
        (err: unknown) => {
          if (!live || call !== asked) return;
          const absent = err instanceof HostError && (err.code === "app-absent" || err.code === "app-not-responding");
          setState(absent ? { status: "no-scheduler" } : { status: "failed", message: err instanceof Error ? err.message : String(err) });
        },
      );
    };
    // Listen first, then ask: a change between the two is heard, never lost.
    const subscription = host.events.subscribe(`${APP_ID}:${event}`, load);
    subscription.then(load, load);
    return () => {
      live = false;
      void subscription.then((s) => s.close(), () => undefined);
    };
  }, [host, method, event, guard, what, asking]);

  return state;
}

export function useJobs(host: HostClient): JobsState {
  return useLive(host, JOBS_LIST_METHOD, JOBS_CHANGED_EVENT, isJobsSnapshot, "a jobs list");
}

export function useServices(host: HostClient): LiveState<ServicesReport> {
  return useLive(host, SERVICES_LIST_METHOD, SERVICES_CHANGED_EVENT, isServicesReport, "a services report");
}

export function useRuns(host: HostClient): LiveState<RunsReport> {
  return useLive(host, RUNS_LIST_METHOD, RUNS_CHANGED_EVENT, isRunsReport, "a runs report");
}

/** The latest finished runs, newest first. */
export function useHistory(host: HostClient, limit: number): LiveState<HistoryPage> {
  return useLive(host, HISTORY_LIST_METHOD, RUNS_CHANGED_EVENT, isHistoryPage, "a history page", { limit });
}

const isRunOrNone = (value: unknown): value is RunView | null => value === null || isRunView(value);
const isRecordOrNone = (value: unknown): value is RunRecord | null => value === null || isRunRecord(value);

/** The service event that ended the session the event `run` started, asked again as runs change;
 *  `null` while that session goes, or when no event says. */
export function useSessionEnd(host: HostClient, job: string, run: string): LiveState<RunRecord | null> {
  return useLive(host, SESSION_END_METHOD, RUNS_CHANGED_EVENT, isRecordOrNone, "a session's end", { job, run });
}

/** One run, going or finished; `null` when there is none. */
export function useRun(host: HostClient, job: string, run: string): LiveState<RunView | null> {
  return useLive(host, RUN_GET_METHOD, RUNS_CHANGED_EVENT, isRunOrNone, "a run", { job, run });
}

/** The end of a run's output, asked again as runs change. */
export function useOutput(host: HostClient, job: string, run: string): LiveState<RunOutput> {
  return useLive(host, RUN_OUTPUT_METHOD, RUNS_CHANGED_EVENT, isRunOutput, "a run's output", { job, run });
}

/** The workspace settings that apply, and the settings file's problems. */
export function useSettings(host: HostClient): LiveState<SettingsReport> {
  return useLive(host, SETTINGS_GET_METHOD, SETTINGS_CHANGED_EVENT, isSettingsReport, "the settings");
}

/** What the Settings view shows read-only about the Mac, asked again when the settings change. */
export function useEnvironment(host: HostClient): LiveState<EnvironmentReport> {
  return useLive(host, ENVIRONMENT_GET_METHOD, SETTINGS_CHANGED_EVENT, isEnvironmentReport, "the environment");
}

/** The workspace's repos as Pomade's Git panel lists them — what a git job's `repos` name
 *  (`jobs/repo-entry.ts`) — followed as they change. */
export function useRepos(host: HostClient): LiveState<GitRepoState[]> {
  const [state, setState] = useState<LiveState<GitRepoState[]>>({ status: "loading" });

  useEffect(() => {
    let live = true;
    const show = (repos: GitRepoState[]): void => {
      if (live) setState({ status: "ready", value: repos });
    };
    const fail = (err: unknown): void => {
      if (live) setState({ status: "failed", message: err instanceof Error ? err.message : String(err) });
    };
    // Watch first, then read: a change between the two is heard, never lost.
    const watch = host.git.watch({}, show);
    watch.then(() => host.git.getState().then(({ repos }) => show(repos), fail), fail);
    return () => {
      live = false;
      void watch.then((w) => w.close(), () => undefined);
    };
  }, [host]);

  return state;
}

/** Pomade's projects as `project.list` answers once, in its order; empty until it does. */
export function useProjectList(host: HostClient): readonly ProjectRef[] {
  const [projects, setProjects] = useState<readonly ProjectRef[]>([]);
  useEffect(() => {
    let live = true;
    host.project.list().then(
      (answer) => {
        if (live) setProjects(answer.projects);
      },
      () => undefined,
    );
    return () => {
      live = false;
    };
  }, [host]);
  return projects;
}

/** Pomade's projects' names by id; a job's project shows by its name ("Workspace" for none, the id
 *  for one Pomade does not have). */
export function useProjectNames(host: HostClient): (id: string | null) => string {
  const names = new Map(useProjectList(host).map((p) => [p.id, p.name]));
  return (id) => (id === null ? "Workspace" : (names.get(id) ?? id));
}

/** The tab's route: the one it opened with, then each one Pomade navigates it to — a navigation
 *  that came before the tab listened (between the handshake and the first render) is caught up from
 *  `host.info`. `open` navigates the tab by itself (a view picked, a card closed) and tells Pomade
 *  (`tabs.setRoute`), so a reload opens there and a notice or `tabs.openApp` to the route the tab
 *  left — the card just closed — navigates it back. */
export function useRoute(host: HostClient): [string, (route: string) => void] {
  const [route, setRoute] = useState(host.welcome.route);
  const toast = useToast();
  const moved = useRef(false);
  useEffect(() => {
    let live = true;
    const off = host.onRouteChange((next) => {
      moved.current = true;
      setRoute(next);
    });
    host.info().then(
      (info) => {
        if (live && !moved.current) setRoute(info.route);
      },
      // Nothing to catch up from: the tab stays at the route it opened with.
      () => undefined,
    );
    return () => {
      live = false;
      off();
    };
  }, [host]);
  const open = useCallback(
    (next: string): void => {
      moved.current = true;
      setRoute(next);
      host.tabs.setRoute(next).catch((err: unknown) => toast(`Pomade did not record where the Runner tab is: ${err instanceof Error ? err.message : String(err)}`));
    },
    [host, toast],
  );
  return [route, open];
}

/** The project Pomade has open — the Workspace scope for none — followed as it changes; `null` until
 *  Pomade answers. */
export function useActiveProject(host: HostClient): ProjectRef | null {
  const [project, setProject] = useState<ProjectRef | null>(null);
  useEffect(() => {
    let live = true;
    const off = host.project.onChange((next) => {
      if (live) setProject(next);
    });
    host.project.getActive().then(
      (active) => {
        if (live) setProject((known) => known ?? active);
      },
      () => undefined,
    );
    return () => {
      live = false;
      off();
    };
  }, [host]);
  return project;
}
