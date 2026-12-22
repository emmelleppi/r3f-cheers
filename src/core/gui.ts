import GUI from 'three/addons/libs/lil-gui.module.min.js';
import { params } from './params';
import { QUALITY_NAMES, qualityName, switchQuality, type QualityName } from './quality';

export function createGui(): GUI {
  const gui = new GUI({ title: 'Bottle' });
  gui.addColor(params, 'liquidColor').name('liquid');
  gui.addColor(params, 'glassColor').name('glass');
  gui.addColor(params, 'capColor').name('cap');
  gui.add(params, 'bubbles', 0, 3, 0.01);
  gui.add(params, 'foam', 0, 2, 0.01);
  gui.add(params, 'condensation', 0, 1, 0.01);
  gui.add(params, 'label');
  gui.add({ quality: qualityName() }, 'quality', QUALITY_NAMES).onChange((name: QualityName) => switchQuality(name));
  if (window.innerWidth < 700) gui.close();
  return gui;
}
