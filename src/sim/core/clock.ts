/**
 * Fixed-step clock: real time goes in, a whole number of equal simulation steps
 * comes out. The simulation is therefore independent of frame rate.
 */
export class FixedStepClock {
  private accumulator = 0;

  constructor(
    readonly stepMs: number,
    private readonly maxStepsPerUpdate = 15,
  ) {}

  /** Adds real time and runs `step` once per whole fixed step. Returns steps run. */
  advance(realDeltaMs: number, step: () => void): number {
    if (!(realDeltaMs > 0)) return 0;
    this.accumulator += realDeltaMs;
    let steps = 0;
    while (this.accumulator >= this.stepMs && steps < this.maxStepsPerUpdate) {
      this.accumulator -= this.stepMs;
      step();
      steps++;
    }
    // Drop backlog after a long stall (tab in background) instead of spiralling.
    if (steps === this.maxStepsPerUpdate) this.accumulator = 0;
    return steps;
  }
}
