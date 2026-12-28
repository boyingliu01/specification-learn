<template>
  <div>
    <div v-if="error" class="card err">{{ error }}</div>
    <div v-else-if="p" class="card">
      <h2>我的学习</h2>
      <div class="row">
        <label><input type="checkbox" v-model="subEnabled" @change="saveSub" /> 周报订阅（每周一推送上周学习统计）</label>
        <span class="meta">{{ subSaved ? '已保存' : '' }}</span>
      </div>
      <div class="row">
        <div>答题 {{ p.totalAttempts }}</div>
        <div>正确率 {{ pct(p.correctRate) }}</div>
        <div>连续打卡 {{ p.streakDays }} 天</div>
        <div>已掌握 {{ p.masteredCount }}</div>
        <div>待复习 {{ p.dueCount }}</div>
      </div>
      <h3>错题本（最近）</h3>
      <ul v-if="p.wrongQuestions.length">
        <li v-for="q in p.wrongQuestions.slice(0, 10)" :key="q.id">[{{ q.dimension }}] {{ truncate(q.prompt, 70) }}</li>
      </ul>
      <p v-else class="meta">暂无错题</p>
      <h3>记忆强度</h3>
      <table>
        <thead><tr><th>题</th><th>间隔(天)</th><th>连续</th><th>下次</th><th>已通过</th></tr></thead>
        <tbody>
          <tr v-for="m in p.memory.slice(0, 15)" :key="m.questionId">
            <td>{{ m.questionId }}</td><td>{{ m.intervalDays }}</td><td>{{ m.streak }}</td><td>{{ dateOnly(m.dueAt) }}</td><td>{{ m.passed ? '✓' : '—' }}</td>
          </tr>
        </tbody>
      </table>
    </div>
  </div>
</template>

<script setup lang="ts">
import { onMounted, ref } from 'vue';
import { api } from '../api.js';
import { getIdentity } from '../state.js';
import { dateOnly, pct, truncate } from '../format.js';

const p = ref<any>(null); const error = ref('');
const subEnabled = ref(false); const subSaved = ref(false);
async function loadSub() {
  const id = getIdentity(); if (!id) return;
  try { const r = await api.get<any>(`/api/users/${encodeURIComponent(id.user_id)}/report-subscription`); subEnabled.value = r.enabled; } catch { /* ignore */ }
}
async function saveSub() {
  const id = getIdentity(); if (!id) return;
  try { await api.put(`/api/users/${encodeURIComponent(id.user_id)}/report-subscription`, { enabled: subEnabled.value, frequency: 'weekly' }); subSaved.value = true; setTimeout(() => { subSaved.value = false; }, 1500); } catch (e: any) { error.value = e.message; }
}
onMounted(async () => {
  const id = getIdentity();
  if (!id) { error.value = '未登录（请在 #/login 进入）'; return; }
  try { p.value = await api.get<any>(`/api/users/${encodeURIComponent(id.user_id)}/progress`); } catch (e: any) { error.value = e.message; }
  await loadSub();
});
</script>
