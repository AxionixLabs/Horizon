import { makeLayer } from "./canvas.js";
import type { BodyAppearance } from "../model/body-appearance.js";

/** The production constellation uses a round shell around a contained logo. */
export function createLogoShell(appearance: BodyAppearance, canvas?: HTMLCanvasElement, resolution = 128) {
  const layer = makeLayer(128, 128, resolution / 128, canvas), c = layer.context;
  const surface = c.createRadialGradient(64, 64, 2, 64, 64, 62);
  surface.addColorStop(0, appearance.light); surface.addColorStop(.58, appearance.dark); surface.addColorStop(1, "#0c1c27");
  c.fillStyle = surface; c.beginPath(); c.arc(64,64,62,0,Math.PI*2); c.fill();
  c.save(); c.clip();
  let state = appearance.seed;
  const random = () => { state=Math.imul(1664525,state)+1013904223|0;return(state>>>0)/4294967296; };
  if (appearance.material === "basalt" || appearance.material === "ivory") {
    for(let i=0;i<34;i++) { const x=random()*128,y=random()*128,r=1+random()*5;
      c.fillStyle="#030a1045";c.beginPath();c.arc(x,y,r,0,Math.PI*2);c.fill();
      c.strokeStyle="#ebddd52a";c.lineWidth=.6;c.beginPath();c.arc(x,y,r,-2.8,-.3);c.stroke(); }
  } else if (appearance.material === "metal" || appearance.material === "copper") {
    c.translate(64,64);c.rotate(-.38);
    for(let i=-70;i<70;i+=4) { c.strokeStyle=i%8?"#eef9ff18":"#010b1828";c.lineWidth=.7;c.beginPath();c.moveTo(-70,i);c.lineTo(70,i+14);c.stroke(); }
  } else {
    for(let i=0;i<12;i++) {const y=i*12-10;c.strokeStyle=i%3?"#d4e9e526":"#030e1924";c.lineWidth=1+random()*3;
      c.beginPath();c.moveTo(-10,y);c.bezierCurveTo(35,y-18,80,y+20,140,y-4);c.stroke();}
  }
  c.restore();
  return layer.image;
}

export function createLogoContent(image: HTMLImageElement, canvas?: HTMLCanvasElement, resolution = 128) {
  const layer = makeLayer(128, 128, resolution / 128, canvas), c = layer.context;
  // The full rectangle fits within the circular shell, including all four corners.
  const scale = 84 / Math.max(image.naturalWidth, image.naturalHeight);
  const width = image.naturalWidth * scale, height = image.naturalHeight * scale;
  c.drawImage(image,64-width/2,64-height/2,width,height);
  return layer.image;
}
