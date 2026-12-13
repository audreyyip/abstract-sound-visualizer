class Mold {
  constructor() {
    this.x = random(width);
    this.y = random(height);

    this.heading = random(360);
    this.vx = cos(this.heading);
    this.vy = sin(this.heading);
    this.rotAngle = 45;

    // Sensor positions (angle and distance now come from the global `params`)
    this.rSensorPos = createVector(0, 0);
    this.lSensorPos = createVector(0, 0);
    this.fSensorPos = createVector(0, 0);
  }

  update() {
    this.vx = cos(this.heading);
    this.vy = sin(this.heading);

    // Move at the music-driven speed, wrapping around the canvas
    this.x = (this.x + this.vx * params.speed + width) % width;
    this.y = (this.y + this.vy * params.speed + height) % height;

    // Sensors
    this.getSensorPos(this.rSensorPos, this.heading + params.sensorAngle);
    this.getSensorPos(this.lSensorPos, this.heading - params.sensorAngle);
    this.getSensorPos(this.fSensorPos, this.heading);

    const r = this.sample(this.rSensorPos);
    const l = this.sample(this.lSensorPos);
    const f = this.sample(this.fSensorPos);

    if (f > l && f > r) {
      // keep going straight
    } else if (f < l && f < r) {
      this.heading += random(1) < 0.5 ? this.rotAngle : -this.rotAngle;
    } else if (l > r) {
      this.heading -= this.rotAngle;
    } else if (r > l) {
      this.heading += this.rotAngle;
    }
  }

  display() {
    noStroke();
    fill(255);
    ellipse(this.x, this.y, params.r * 2, params.r * 2);
  }

  sample(pos) {
    const index = 4 * (d * floor(pos.y)) * (d * width) + 4 * (d * floor(pos.x));
    return pixels[index];
  }

  getSensorPos(sensor, angle) {
    sensor.x = (this.x + params.sensorDist * cos(angle) + width) % width;
    sensor.y = (this.y + params.sensorDist * sin(angle) + height) % height;
  }
}
