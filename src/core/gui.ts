import GUI from 'three/addons/libs/lil-gui.module.min.js';
import { params } from './params';

export function createGui(): GUI {
  const gui = new GUI({ title: 'Bottle' });
  gui.addColor(params, 'liquidColor').name('liquid');
  gui.addColor(params, 'glassColor').name('glass');
  gui.addColor(params, 'capColor').name('cap');
  return gui;
}
