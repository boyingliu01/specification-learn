<template>
  <div class="card">
    <h2>反馈复审队列</h2>
    <div v-if="error" class="err">{{ error }}</div>
    <p v-if="!queue.length" class="meta">暂无待处理反馈</p>
    <div v-for="item in queue" :key="item.question_id" class="card">
      <h3>{{ item.question_id }} <span class="meta">（{{ item.open_count }} 条）</span></h3>
      <ul><li v-for="f in item.feedback" :key="f.id">[{{ f.reason }}] {{ f.comment ?? '' }}</li></ul>
      <button @click="resolve(item.question_id, 'retire')">退役</button>
      <button class="secondary" @click="resolve(item.question_id, 'dismiss')">忽略</button>
    </div>
  </div>
</template>
<script setup lang="ts">
import { onMounted, ref } from 'vue';
import { api } from '../api.js';
const queue = ref<any[]>([]); const error = ref('');
async function load() { try { queue.value = (await api.get<any>('/api/questions/feedback/queue')).queue; } catch (e: any) { error.value = e.message; } }
async function resolve(id: string, action: string) { try { await api.post(`/api/questions/${id}/feedback/resolve`, { action }); await load(); } catch (e: any) { error.value = e.message; } }
onMounted(load);
</script>
