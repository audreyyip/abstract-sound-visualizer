// Same slime mold agent as before, but it senses its own species' trail grid
// instead of reading canvas pixels, so each species can have its own colour.
class Mold {
  constructor(sp) {
    this.sp = sp;
    this.x = random(cols);
    this.y = random(rows);
    this.heading = random(TWO_PI);
  }

  sense(angle, dist) {
    const x = (floor(this.x + dist * cos(angle)) % cols + cols) % cols;
    const y = (floor(this.y + dist * sin(angle)) % rows + rows) % rows;
    return trail[this.sp][y * cols + x];
  }

  update(speed, dist, amount) {
    const SENSOR_ANGLE = radians(75), ROT = radians(45);
    const f = this.sense(this.heading, dist);
    const l = this.sense(this.heading - SENSOR_ANGLE, dist);
    const r = this.sense(this.heading + SENSOR_ANGLE, dist);

    if (f > l && f > r) {
      // keep going straight
    } else if (f < l && f < r) {
      this.heading += random() < 0.5 ? ROT : -ROT;
    } else if (l > r) {
      this.heading -= ROT;
    } else if (r > l) {
      this.heading += ROT;
    }

    this.x = (this.x + cos(this.heading) * speed + cols) % cols;
    this.y = (this.y + sin(this.heading) * speed + rows) % rows;

    const t = trail[this.sp], i = (floor(this.y) % rows) * cols + (floor(this.x) % cols);
    t[i] = min(t[i] + amount, 3);
  }
}
