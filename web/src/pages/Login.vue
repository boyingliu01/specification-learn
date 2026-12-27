<template>
  <div class="card">
    <h2>身份（开发模式 / 网关身份占位）</h2>
    <p class="hint">生产环境请通过网关登录；这里仅用于本地开发与试点演示。</p>
    <div v-if="!isDev" class="err">生产构建不提供客户端身份输入，请通过网关访问。</div>
    <div v-else>
      <label>user_id <input v-model="userId" /></label>
      <label>role
        <select v-model="role"><option>learner</option><option>editor</option><option>admin</option></select>
      </label>
      <button @click="save">进入</button>
    </div>
  </div>
</template>

<script setup lang="ts">
import { ref } from 'vue';
import { setIdentity } from '../state.js';
const isDev = import.meta.env.DEV;
const userId = ref('');
const role = ref<'learner' | 'editor' | 'admin'>('learner');
function save() {
  if (!userId.value.trim()) return;
  setIdentity({ user_id: userId.value.trim(), role: role.value });
  location.hash = '#/practice';
}
</script>
