export interface AutosaveSchedulerOptions {
  debounceMs: number;
  maxMs: number;
  flush: () => Promise<void> | void;
}

export class AutosaveScheduler {
  private debounceHandle: ReturnType<typeof setTimeout> | null = null;
  private maxHandle: ReturnType<typeof setTimeout> | null = null;
  private dirty = false;

  constructor(private readonly options: AutosaveSchedulerOptions) {}

  markDirty(): void {
    this.dirty = true;

    if (this.debounceHandle) {
      clearTimeout(this.debounceHandle);
    }

    this.debounceHandle = setTimeout(() => {
      void this.flushNow();
    }, this.options.debounceMs);

    if (!this.maxHandle) {
      this.maxHandle = setTimeout(() => {
        void this.flushNow();
      }, this.options.maxMs);
    }
  }

  async flushNow(): Promise<void> {
    if (!this.dirty) {
      return;
    }

    this.clearTimers();
    this.dirty = false;
    await this.options.flush();
  }

  dispose(): void {
    this.clearTimers();
    this.dirty = false;
  }

  isDirty(): boolean {
    return this.dirty;
  }

  private clearTimers(): void {
    if (this.debounceHandle) {
      clearTimeout(this.debounceHandle);
      this.debounceHandle = null;
    }

    if (this.maxHandle) {
      clearTimeout(this.maxHandle);
      this.maxHandle = null;
    }
  }
}