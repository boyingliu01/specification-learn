<template>
  <div class="layout">
    <header class="topbar">
      <span class="brand">规范学习助手</span>
      <nav v-if="identity">
        <a href="#/practice">每日一练</a>
        <a href="#/learn">学习页</a>
        <a href="#/feynman">费曼复述</a>
        <a v-if="identity.role === 'admin'" href="#/admin">管理后台</a>
      </nav>
      <span class="who" v-if="identity">{{ identity.user_id }} · {{ identity.role }} <a href="#/login">切换</a></span>
    </header>
    <main>
      <component :is="page" :params="route.params" @nav="onNav" />
    </main>
  </div>
</template>

<script setup lang="ts">
import { computed, onMounted, onUnmounted, ref } from 'vue';
import { getIdentity, type Identity } from './state.js';
import { parseHash, navigate } from './router.js';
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

const route = ref(parseHash(location.hash));
const identity = ref<Identity | null>(getIdentity());
const map: Record<string, any> = { practice: Practice, learn: Learn, recheck: Recheck, admin: AdminHome, feynman: Feynman, 'admin-maintenance': AdminMaintenance, 'admin-questions': AdminQuestions, 'admin-feedback': AdminFeedback, 'admin-stats': AdminStats, 'admin-audit': AdminAudit, login: Login };
const page = computed(() => map[route.value.name] ?? Practice);
function onHash() { route.value = parseHash(location.hash); identity.value = getIdentity(); }
function onNav(name: string) { scrollTo(0, 0); }
onMounted(() => window.addEventListener('hashchange', onHash));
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
button { background: #2563eb; color: #fff; border: 0; border-radius: 6px; padding: 6px 14px; cursor: pointer; }
button.secondary { background: #64748b; }
input, select, textarea { border: 1px solid #cbd5e1; border-radius: 6px; padding: 6px 10px; }
table { width: 100%; border-collapse: collapse; font-size: 14px; }
th, td { text-align: left; padding: 6px 8px; border-bottom: 1px solid #e5e7eb; }
.bar { height: 12px; background: #dbeafe; border-radius: 6px; overflow: hidden; }
.bar > i { display: block; height: 100%; background: #2563eb; }
.err { color: #dc2626; }
.ok { color: #16a34a; }
</style>
