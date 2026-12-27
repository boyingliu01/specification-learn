<template>
  <div class="card">
    <h2>反馈复审队列</h2>
    <div class="row">
      <label>状态
        <select v-model="status" @change="load">
          <option value="open">待处理</option>
          <option value="resolved">已处理</option>
        </select>
      </label>
      <button @click="load">刷新</button>
    </div>
    <div v-if="error" class="err">{{ error }}</div>
    <p v-if="!queue.length" class="meta">暂无反馈</p>
    <div v-for="item in queue" :key="item.question_id" class="card">
      <h3>{{ item.question_id }} <span class="meta">（{{ item.open_count }} 条）</span></h3>
      <p class="meta">{{ excerpts[item.question_id] ?? '' }}</p>
      <ul><li v-for="f in item.feedback" :key="f.id">[{{ reasonLabel(f.reason) }}] {{ f.comment ?? '' }}</li></ul>
      <div v-if="status === 'open'">
        <input v-model="notes[item.question_id]" placeholder="处置备注（可选）" />
        <button @click="resolve(item.question_id, 'retire')">退役</button>
        <button class="secondary" @click="resolve(item.question_id, 'dismiss')">忽略</button>
      </div>
    </div>
  </div>
</template>
<script setup lang="ts">
import { onMounted, reactive, ref } from 'vue';
import { api } from '../api.js';
import { reasonLabel } from '../labels.js';
const queue = ref<any[]>([]); const error = ref(''); const status = ref<'open' | 'resolved'>('open');
const notes = reactive<Record<string, string>>({});
const excerpts = reactive<Record<string, string>>({});
async function load() {
  error.value = '';
  try {
    queue.value = (await api.get<any>(`/api/questions/feedback/queue?status=${status.value}`)).queue;
    for (const item of queue.value) {
      if (excerpts[item.question_id] === undefined) {
        try { const q = await api.get<any>(`/api/questions/${item.question_id}`); excerpts[item.question_id] = q.question.prompt.slice(0, 60); } catch { excerpts[item.question_id] = ''; }
      }
    }
  } catch (e: any) { error.value = e.message; }
}
async function resolve(id: string, action: string) {
  try { await api.post(`/api/questions/${id}/feedback/resolve`, { action, note: notes[id] || undefined }); await load(); } catch (e: any) { error.value = e.message; }
}
onMounted(load);
</script>
