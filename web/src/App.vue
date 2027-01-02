<template>
  <div class="layout">
    <a class="skip-link" href="#main">跳到主要内容</a>
    <header class="topbar">
      <span class="brand">规范学习助手</span>
      <nav v-if="identity" aria-label="主导航">
        <a href="#/practice">每日一练</a>
        <a href="#/learn">学习页</a>
        <a href="#/feynman">费曼复述</a>
        <a v-if="identity.role === 'admin'" href="#/admin">管理后台</a>
        <a v-else-if="identity.role === 'editor'" href="#/admin/questions">题库</a>
      </nav>
      <span class="who" v-if="identity">{{ identity.user_id }} · {{ identity.role }} <a href="/auth/logout">退出</a></span>
      <span class="who" v-else-if="ready"><a href="#/login">登录</a></span>
    </header>
    <main id="main" tabindex="-1">
      <div v-if="!ready" class="card" role="status" aria-live="polite">加载中…</div>
      <component v-else :is="page" :key="route.name + '|' + JSON.stringify(route.params)" :params="route.params" @nav="onNav" />
    </main>
  </div>
</template>

<script setup lang="ts">
import { computed, onMounted, onUnmounted, ref } from 'vue';
import { getIdentity, setIdentity, clearIdentity, type Identity } from './state.js';
import { parseHash, navigate } from './router.js';
import { api } from './api.js';
import Practice from './pages/Practice.vue';
import Learn from './pages/Learn.vue';
import Recheck from './pages/Recheck.vue';
import AdminHome from './pages/AdminHome.vue';
import AdminQuestions from './pages/AdminQuestions.vue';
import AdminFeedback from './pages/AdminFeedback.vue';
import AdminStats from './pages/AdminStats.vue';
import AdminAudit from './pages/AdminAudit.vue';
import Login from './pages/Login.vue';
import Feynman from './pages/Feynman.vue';
import AdminMaintenance from './pages/AdminMaintenance.vue';
import AdminUsers from './pages/AdminUsers.vue';

const route = ref(parseHash(location.hash));
const identity = ref<Identity | null>(getIdentity());
const ready = ref(false);
const map: Record<string, any> = { practice: Practice, learn: Learn, recheck: Recheck, admin: AdminHome, feynman: Feynman, 'admin-maintenance': AdminMaintenance, 'admin-users': AdminUsers, 'admin-questions': AdminQuestions, 'admin-feedback': AdminFeedback, 'admin-stats': AdminStats, 'admin-audit': AdminAudit, login: Login };
const page = computed(() => map[route.value.name] ?? Practice);
function onHash() { route.value = parseHash(location.hash); }
function onNav(_name: string) { scrollTo(0, 0); }
async function refreshIdentity() {
  try {
    const me = await api.get<{ user_id: string; role: Identity['role'] }>('/api/me');
    const id: Identity = { user_id: me.user_id, role: me.role };
    setIdentity(id);
    identity.value = id;
  } catch {
    clearIdentity();
    identity.value = null;
    if (route.value.name !== 'login') location.hash = '#/login';
  }
}
onMounted(async () => {
  window.addEventListener('hashchange', onHash);
  await refreshIdentity();
  ready.value = true;
});
onUnmounted(() => window.removeEventListener('hashchange', onHash));
void navigate;
</script>

<style>
body { font-family: system-ui, sans-serif; margin: 0; background: #f7f8fa; color: #222; }
.topbar { display: flex; gap: 16px; align-items: center; padding: 10px 20px; background: #1f2937; color: #fff; }
.topbar a { color: #cbd5e1; text-decoration: none; margin-right: 12px; }
.brand { font-weight: 700; }
.who { margin-left: auto; font-size: 13px; }
main { max-width: 1000px; margin: 0 auto; padding: 20px; }
.card { background: #fff; border-radius: 8px; padding: 16px; margin-bottom: 16px; box-shadow: 0 1px 3px rgba(0,0,0,.08); }
.row { display: flex; gap: 12px; flex-wrap: wrap; align-items: center; margin-bottom: 8px; }
.meta { color: #64748b; font-size: 12px; }
.tag { background: #fde68a; border-radius: 4px; padding: 1px 6px; font-size: 12px; }
.source-box { background: #eff6ff; border-left: 3px solid #2563eb; padding: 6px 10px; margin: 8px 0; font-size: 13px; }
.source-box a { margin-left: 8px; }
.ordering ol { padding-left: 20px; }
.ordering li { margin: 6px 0; }
.ordering li button { margin-left: 6px; }
button { background: #2563eb; color: #fff; border: 0; border-radius: 6px; padding: 6px 14px; cursor: pointer; }
button.secondary { background: #64748b; }
a.btn { display: inline-block; background: #2563eb; color: #fff; border-radius: 6px; padding: 8px 16px; text-decoration: none; margin: 6px 0; }
input, select, textarea { border: 1px solid #cbd5e1; border-radius: 6px; padding: 6px 10px; }
textarea { width: 100%; box-sizing: border-box; }
table { width: 100%; border-collapse: collapse; font-size: 14px; }
th, td { text-align: left; padding: 6px 8px; border-bottom: 1px solid #e5e7eb; vertical-align: top; }
.bar { height: 12px; background: #dbeafe; border-radius: 6px; overflow: hidden; }
.bar > i { display: block; height: 100%; background: #2563eb; }
.err { color: #dc2626; }
.ok { color: #16a34a; }
.skip-link { position: absolute; left: -9999px; top: 0; background: #fff; color: #1f2937; padding: 8px 12px; z-index: 10; }
.skip-link:focus { left: 8px; top: 8px; }
a:focus-visible, button:focus-visible, input:focus-visible, select:focus-visible, textarea:focus-visible { outline: 2px solid #2563eb; outline-offset: 2px; }
@media (max-width: 720px) {
  .topbar { flex-wrap: wrap; gap: 8px; padding: 10px 12px; }
  .topbar nav { order: 3; width: 100%; display: flex; flex-wrap: wrap; gap: 8px; }
  .topbar nav a { margin-right: 0; }
  .who { margin-left: 0; font-size: 12px; }
  main { padding: 12px; }
  .card { padding: 12px; }
  .row { gap: 8px; }
  input, select, textarea { max-width: 100%; }
  table { display: block; overflow-x: auto; white-space: nowrap; }
}
</style>
