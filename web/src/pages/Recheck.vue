<template>
  <div class="card">
    <h2>规范抽考</h2>
    <div v-if="error" class="err">{{ error }}</div>
    <div v-if="result">
      <p :class="result.passed ? 'ok' : 'err'">{{ result.passed ? '通过！' : '未通过，下次再来' }}（答对 {{ result.correct }}/{{ result.judgeable ?? result.total }}）</p>
    </div>
    <div v-else-if="task && questions.length === 0">
      <p>加载题目…</p>
    </div>
    <div v-else>
      <div v-for="q in questions" :key="q.id" class="q">
        <h4>{{ q.prompt }}</h4>
        <label v-for="opt in q.options ?? []" :key="opt"><input type="radio" :value="opt" v-model="answers[q.id]" /> {{ opt }}</label>
      </div>
      <button v-if="questions.length" @click="submit">提交抽考</button>
    </div>
  </div>
</template>

<script setup lang="ts">
import { onMounted, reactive, ref } from 'vue';
import { api } from '../api.js';
const props = defineProps<{ params: Record<string, string> }>();
const task = ref<any>(null); const questions = ref<any[]>([]); const answers = reactive<Record<string, string>>({});
const result = ref<any>(null); const error = ref('');
onMounted(async () => {
  try {
    task.value = await api.get<any>(`/api/recheck/${props.params.id}`);
    for (const qid of task.value.question_ids ?? []) {
      const q = await api.get<any>(`/api/questions/${qid}`);
      questions.value.push(q.question);
    }
  } catch (e: any) { error.value = e.message; }
});
async function submit() {
  try {
    const list = Object.entries(answers).map(([question_id, answer]) => ({ question_id, answer }));
    result.value = await api.post<any>(`/api/recheck/${props.params.id}/attempts`, { answers: list });
  } catch (e: any) { error.value = e.message; }
}
</script>
