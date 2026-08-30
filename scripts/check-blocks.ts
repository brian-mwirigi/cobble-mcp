import minecraftData from 'minecraft-data';

const mcData = minecraftData('1.21.11') || minecraftData('1.21.4');
console.log('smooth_quartz block:', mcData.blocksByName['smooth_quartz']);
console.log('smooth_quartz item:', mcData.itemsByName['smooth_quartz']);
console.log('glass block:', mcData.blocksByName['glass']);
console.log('glass item:', mcData.itemsByName['glass']);
console.log('sea_lantern block:', mcData.blocksByName['sea_lantern']);
console.log('sea_lantern item:', mcData.itemsByName['sea_lantern']);
