/**
 * Asks the player what to do when a game's thread couldn't be looked up before
 * posting in it. ThreadQuestionModal shows the question; a post waits for the
 * answer. With no screen to ask on, a new thread starts.
 */
export type ThreadAnswer = "retry" | "new" | "cancel";

let answers: ((answer: ThreadAnswer) => void)[] = [];
const listeners = new Set<() => void>();

export const isAskingAboutThread = () => answers.length > 0;

export function subscribeThreadQuestion(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

/** Posts that ask at the same time share one question and its answer. */
export function askAboutThread(): Promise<ThreadAnswer> {
  if (listeners.size === 0) return Promise.resolve("new");
  return new Promise((resolve) => {
    answers.push(resolve);
    listeners.forEach((l) => l());
  });
}

export function answerAboutThread(answer: ThreadAnswer): void {
  const waiting = answers;
  answers = [];
  listeners.forEach((l) => l());
  waiting.forEach((resolve) => resolve(answer));
}
