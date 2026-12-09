// chrome.storage.local layout:
//   recording: boolean, startedAt: number, stepIds: string[]
//   step:<id>: StoredStep        (one key per step, so screenshots aren't rewritten on every append)
//   meta: GuideMeta | null, settings: Settings

import { DEFAULT_SETTINGS, type GuideMeta, type Settings, type StoredStep } from "./types";

const local = () => chrome.storage.local;
const stepKey = (id: string) => `step:${id}`;

export async function getRecordingState(): Promise<{ recording: boolean; startedAt: number; stepIds: string[] }> {
  const s = await local().get(["recording", "startedAt", "stepIds"]);
  return { recording: !!s.recording, startedAt: s.startedAt ?? 0, stepIds: s.stepIds ?? [] };
}

export async function getSteps(): Promise<StoredStep[]> {
  const { stepIds } = await getRecordingState();
  if (!stepIds.length) return [];
  const data = await local().get(stepIds.map(stepKey));
  return stepIds.map((id) => data[stepKey(id)]).filter(Boolean);
}

export async function appendStep(step: StoredStep): Promise<number> {
  const { stepIds } = await getRecordingState();
  stepIds.push(step.id);
  await local().set({ [stepKey(step.id)]: step, stepIds });
  return stepIds.length;
}

export async function saveStep(step: StoredStep): Promise<void> {
  await local().set({ [stepKey(step.id)]: step });
}

export async function saveSteps(steps: StoredStep[]): Promise<void> {
  await local().set(Object.fromEntries(steps.map((s) => [stepKey(s.id), s])));
}

export async function deleteStep(id: string): Promise<void> {
  const { stepIds } = await getRecordingState();
  await local().remove(stepKey(id));
  await local().set({ stepIds: stepIds.filter((x) => x !== id) });
}

export async function clearRecording(): Promise<void> {
  const { stepIds } = await getRecordingState();
  await local().remove([...stepIds.map(stepKey), "meta"]);
  await local().set({ stepIds: [] });
}

export async function getMeta(): Promise<GuideMeta | null> {
  return (await local().get("meta")).meta ?? null;
}

export async function saveMeta(meta: GuideMeta | null): Promise<void> {
  await local().set({ meta });
}

export async function getSettings(): Promise<Settings> {
  const { settings } = await local().get("settings");
  return { ...DEFAULT_SETTINGS, ...(settings ?? {}) };
}

export async function saveSettings(settings: Settings): Promise<void> {
  await local().set({ settings });
}
