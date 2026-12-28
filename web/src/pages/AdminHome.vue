<template>
  <div>
    <div v-if="error" class="card err">{{ error }}</div>
    <div v-else-if="d" class="card">
      <h2>管理后台</h2>
      <div class="row">
        <div>用户 {{ d.users }}</div>
        <div>题目 {{ d.questions }}</div>
        <div>答题 {{ d.attempts }}</div>
        <div>待处理反馈 {{ d.open_feedback }}</div>
        <div>待抽检费曼 {{ d.pending_feynman }}</div>
      </div>
      <p class="meta">最近调度：{{ d.last_scheduler ? `${d.last_scheduler.task} ${d.last_scheduler.status} ${d.last_scheduler.local_date}` : '无' }}</p>
      <nav>
        <a href="#/admin/questions">题库</a> ·
        <a href="#/admin/users">用户</a> ·
        <a href="#/admin/feedback">反馈</a> ·
        <a href="#/admin/stats">统计</a> ·
        <a href="#/admin/audit">审计</a> ·
        <a href="#/admin/maintenance">维护</a>
      </nav>
    </div>
  </div>
</template>
<script setup lang="ts">
import { onMounted, ref } from 'vue';
import { api } from '../api.js';
const d = ref<any>(null); const error = ref('');
onMounted(async () => { try { d.value = await api.get('/api/admin/dashboard'); } catch (e: any) { error.value = e.message; } });
</script>
