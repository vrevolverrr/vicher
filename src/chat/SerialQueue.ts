/** Runs tasks one at a time, in the order they were given; a task that fails does not stop the ones after it. */
export class SerialQueue {
  private tail: Promise<void> = Promise.resolve();

  run<T>(task: () => Promise<T>): Promise<T> {
    const run = this.tail.then(task);
    this.tail = run.then(() => undefined, () => undefined);
    return run;
  }

  /** Resolves once every task given so far has ended. */
  idle(): Promise<void> {
    return this.tail;
  }
}
