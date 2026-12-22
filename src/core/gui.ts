import GUI from 'three/addons/libs/lil-gui.module.min.js';
import { params } from './params';

export function createGui(): GUI {
  const gui = new GUI({ title: 'Bottle' });
  gui.addColor(params, 'liquidColor').name('liquid');
  gui.addColor(params, 'glassColor').name('glass');
  gui.addColor(params, 'capColor').name('cap');
  gui.add(params, 'bubbles', 0, 3, 0.01);
  gui.add(params, 'foam', 0, 2, 0.01);
  gui.add(params, 'condensation', 0, 1, 0.01);
  return gui;
}
