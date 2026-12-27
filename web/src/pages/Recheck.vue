<template>
  <div class="card">
    <h2>规范抽考</h2>
    <div v-if="error" class="err">{{ error }}</div>
    <div v-if="result">
      <p :class="result.passed ? 'ok' : 'err'">{{ result.passed ? '通过！' : '未通过，下次再来' }}（答对 {{ result.correct }}/{{ result.judgeable }}）</p>
      <ul>
        <li v-for="it in result.items" :key="it.question_id">
          {{ it.question_id }} — <span :class="it.correct ? 'ok' : 'err'">{{ it.correct ? '对' : '错' }}</span>
        </li>
      </ul>
      <button class="secondary" @click="reload">刷新结果</button>
    </div>
    <div v-else-if="!questions.length && nullTask">
      <p class="meta">题目已下架（{{ missing.join(', ') }}），无法作答。</p>
    </div>
    <div v-else>
      <div v-for="q in questions" :key="q.id" class="q">
        <div class="meta">{{ typeLabel(q.type) }} · {{ q.dimension }}</div>
        <h4>{{ q.prompt }}</h4>
        <label v-for="opt in q.options ?? []" :key="opt"><input type="radio" :value="opt" v-model="answers[q.id]" /> {{ opt }}</label>
        <button class="secondary" @click="flag(q.id)">这题有问题</button>
      </div>
      <button v-if="questions.length" @click="submit">提交抽考</button>
    </div>
  </div>
</template>

<script setup lang="ts">
import { onMounted, reactive, ref } from 'vue';
import { api } from '../api.js';
import { typeLabel } from '../labels.js';
const props = defineProps<{ params: Record<string, string> }>();
const questions = ref<any[]>([]); const missing = ref<string[]>([]); const answers = reactive<Record<string, string>>({});
const result = ref<any>(null); const error = ref(''); const nullTask = ref(false);
onMounted(load);
async function load() {
  try {
    const r = await api.get<any>(`/api/recheck/${props.params.id}/questions`);
    questions.value = r.questions ?? [];
    missing.value = r.missing ?? [];
    if (questions.value.length === 0) nullTask.value = true;
  } catch (e: any) { error.value = e.message; }
}
async function reload() {
  try { result.value = await api.get<any>(`/api/recheck/${props.params.id}/result`); } catch (e: any) { error.value = e.message; }
}
async function submit() {
  try {
    const list = Object.entries(answers).map(([question_id, answer]) => ({ question_id, answer }));
    await api.post<any>(`/api/recheck/${props.params.id}/attempts`, { answers: list });
    await reload();
  } catch (e: any) { error.value = e.message; }
}
async function flag(qid: string) {
  try { await api.post(`/api/questions/${qid}/feedback`, { reason: 'ambiguous' }); } catch (e: any) { error.value = e.message; }
}
</script>
