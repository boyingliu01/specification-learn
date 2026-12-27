<template>
  <div>
    <div class="card">
      <h2>费曼复述</h2>
      <div class="row">
        <input v-model="questionId" placeholder="题号（feynman 题）" />
        <input v-model="answerText" placeholder="用你自己的话复述（20–2000 字）" style="flex:1" />
        <button @click="submit">提交</button>
      </div>
      <div v-if="error" class="err">{{ error }}</div>
      <div v-if="sent" class="ok">已提交（{{ sent }}）</div>
    </div>
    <div class="card">
      <h3>我的提交（{{ total }}）</h3>
      <p v-if="!items.length" class="meta">暂无提交</p>
      <div v-for="s in items" :key="s.id" class="item">
        <div>{{ s.question_id }} · {{ statusLabel(s.status) }} · {{ s.sampled ? '已抽检' : '未抽检' }}</div>
        <div v-if="s.assist" class="meta">要点覆盖：{{ s.assist.coversPoints?.length ?? 0 }} / 缺失 {{ s.assist.missing?.length ?? 0 }} · {{ s.assist.note }}</div>
      </div>
    </div>
  </div>
</template>
<script setup lang="ts">
import { onMounted, ref } from 'vue';
import { api } from '../api.js';
const questionId = ref(''); const answerText = ref(''); const error = ref(''); const sent = ref('');
const items = ref<any[]>([]); const total = ref(0);
function statusLabel(s: string) { return { pending: '待审核', approved: '已通过', rejected: '未通过' }[s] ?? s; }
async function load() {
  try { const r = await api.get<any>('/api/feynman/submissions?limit=50'); items.value = r.items; total.value = r.total; } catch (e: any) { error.value = e.message; }
}
async function submit() {
  error.value = '';
  try {
    const r = await api.post<any>('/api/feynman/submissions', { question_id: questionId.value.trim(), answer_text: answerText.value });
    sent.value = `#${r.id}`; answerText.value = ''; await load();
  } catch (e: any) { error.value = e.message; }
}
onMounted(load);
</script>
