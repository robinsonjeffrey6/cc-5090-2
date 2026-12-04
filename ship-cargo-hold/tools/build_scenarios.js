/* 由 scenarios/*.json 生成 src/scenarios.js，保证 GUI 与局面文件单一数据源。
 * 用法：node tools/build_scenarios.js
 */
const fs = require('fs');
const path = require('path');

const root = path.join(__dirname, '..');
const ids = ['four_point_cargo', 'stern_pair', 'unequal_arm'];
const scenarios = ids.map((id) =>
  JSON.parse(fs.readFileSync(path.join(root, 'scenarios', id + '.json'), 'utf8'))
);
fs.writeFileSync(
  path.join(root, 'src', 'scenarios.js'),
  '// 由 scenarios/*.json 生成，勿手改：node tools/build_scenarios.js\n' +
    'window.SCENARIOS = ' + JSON.stringify(scenarios, null, 2) + ';\n'
);
console.log('src/scenarios.js 已生成，局面数：', scenarios.length);
