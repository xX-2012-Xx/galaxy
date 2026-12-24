/* Собирает игру в один самодостаточный index.html:
   CSS и все скрипты встраиваются внутрь, внешних файлов не нужно. */
const fs = require('fs');
const path = require('path');

const root = path.join(__dirname, '..');
const read = p => fs.readFileSync(path.join(root, p), 'utf8');

let html = read('index.html');
const css = read('style.css');
const js = ['js/data.js', 'js/gen.js', 'js/i18n.js', 'js/travel.js',
  'js/biosphere.js', 'js/fauna.js', 'js/game.js', 'js/planet-art.js', 'js/origin-anim.js', 'js/ui-art.js', 'js/ui-modals.js', 'js/ui-panels.js', 'js/ui.js'].map(read);

html = html.replace(
  '<link rel="stylesheet" href="style.css">',
  '<style>\n' + css + '\n</style>'
);

const tags = [
  '<script src="js/data.js"></script>',
  '<script src="js/gen.js"></script>',
  '<script src="js/i18n.js"></script>',
  '<script src="js/travel.js"></script>',
  '<script src="js/biosphere.js"></script>',
  '<script src="js/fauna.js"></script>',
  '<script src="js/game.js"></script>',
  '<script src="js/planet-art.js"></script>',
  '<script src="js/origin-anim.js"></script>',
  '<script src="js/ui-art.js"></script>',
  '<script src="js/ui-modals.js"></script>',
  '<script src="js/ui-panels.js"></script>',
  '<script src="js/ui.js"></script>'
];

tags.forEach((tag, i) => {
  // защита на случай, если внутри скрипта встретится </script>
  const safe = js[i].replace(/<\/script/gi, '<\\/script');
  html = html.replace(tag, '<script>\n' + safe + '\n</script>');
});

const out = path.join(root, 'galaxy-single.html');
fs.writeFileSync(out, html, 'utf8');
console.log('готово:', out, (fs.statSync(out).size / 1024).toFixed(1) + ' КБ');
