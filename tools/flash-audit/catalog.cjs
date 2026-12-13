'use strict';

const fs = require('node:fs');
const path = require('node:path');
const services = JSON.parse(fs.readFileSync(path.join(process.argv[2], 'services.json'), 'utf8'));
const union = values => [...new Set(values)].sort().join(', ') || '—';
console.log('# 客户端服务索引');
console.log();
console.log('由 tools/flash-audit/catalog.cjs 生成。常量及封装来自 P-code，字段为 FFDec 重建的各调用点静态候选并集，分支可能互斥。没有服务器响应样本。');
console.log('请求列省略公共字段。回调列仅列参数直接读取路径的前两层，动态键保留方括号。横线表示未识别，不能据此认定为空。调用次数按主客户端静态位置统计。');
console.log('完整路径、调用者和回调见本地产物 services.json。协议与人工核对结果见[分析记录](README.md)。');
console.log();
console.log('| 常量 | 服务 | SendAndSelect 封装 | 调用点 | 业务请求键 | 回调读取候选 |');
console.log('| --- | --- | --- | ---: | --- | --- |');
for (const { id, service, wrapper, calls } of services) {
  const request = union(calls.flatMap(c => c.request));
  const response = union(calls.flatMap(c => c.response.map(r => r.match(/\[[^\]]+\]|[\w$]+/g).slice(0, 2).join('.'))));
  console.log('| ' + [id, service, wrapper, calls.length, request, response].join(' | ') + ' |');
}
