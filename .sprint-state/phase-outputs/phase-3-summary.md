# Phase 3/6 BUILD — Summary (v7)

- 后端：src/http/static.ts（静态托管：GET /、GET /assets/*、路径规范化+realpath、穿越/隐藏/目录 404、非 GET 405、nosniff+CSP+no-cache）；app.ts PUBLIC 静态路径 + 405；GET /api/admin/dashboard [admin]；server.ts 生产 fail-fast（NODE_ENV=production 缺 GATEWAY_SECRET）；config staticDir。
- 前端：web/（Vue3+Vite+TS，手写 hash 路由）src/{state,router,api,format}.ts、App.vue、pages/{Login,Practice,Learn,Recheck,AdminHome,AdminQuestions,AdminFeedback,AdminStats,AdminAudit}.vue、logic.spec.ts（10 tests）。
- 脚本：根 package.json build:web/test:web；.gitignore web/dist、web/node_modules；eslint 忽略 web/dist。
- 测试：后端 17 文件 137 tests（+5 static/dashboard）；web 10 tests；tsc/eslint/build 通过；vite build 成功。
