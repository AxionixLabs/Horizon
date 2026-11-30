/** Follow the display, reduce particles before cadence, and recover without oscillation. */
export class RenderBudget {
  private period = 1000 / 60;
  private cost = 0;
  private pressure = 0;
  private relief = 0;
  private frame = 0;
  private tier = 0;

  get economy() { return this.tier > 0; }
  get stride() { return this.tier < 2 ? 1 : 2; }

  next(elapsed: number) {
    // A delayed frame cannot be mistaken for a slower display. Allow 60–240 Hz.
    if (elapsed >= 4 && elapsed < this.period * 1.12) this.period += (elapsed - this.period) * .15;
    return ++this.frame % this.stride === 0;
  }

  sample(milliseconds: number) {
    this.cost += (milliseconds - this.cost) * .08;
    const limit = Math.min(9, this.period * .55);
    this.pressure = this.cost > limit ? this.pressure + 1 : 0;
    this.relief = this.cost < limit * .55 ? this.relief + 1 : 0;
    // Sustained pressure only: texture loading and the first drag must not reduce quality.
    if (this.pressure >= 24 && this.tier < 2) { this.tier++; this.pressure = this.relief = 0; }
    else if (this.relief >= 180 && this.tier > 0) { this.tier--; this.pressure = this.relief = 0; }
  }
}
