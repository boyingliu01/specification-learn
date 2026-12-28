<template>
  <div class="card">
    <h2>用户管理</h2>
    <div class="row">
      <label>角色
        <select v-model="roleFilter" @change="load"><option value="">全部</option><option>learner</option><option>editor</option><option>admin</option></select>
      </label>
      <label>状态
        <select v-model="statusFilter" @change="load"><option value="">全部</option><option>active</option><option>disabled</option><option>merged</option></select>
      </label>
      <button @click="load">刷新</button>
      <span class="meta">共 {{ total }} 人</span>
    </div>
    <div class="row">
      <label>新用户 ID <input v-model="newUid" placeholder="user_id" /></label>
      <label>角色
        <select v-model="newRole"><option>learner</option><option>editor</option><option>admin</option></select>
      </label>
      <button @click="register">注册用户</button>
    </div>
    <div v-if="error" class="err">{{ error }}</div>
    <div v-if="msg" class="ok">{{ msg }}</div>
    <table>
      <thead><tr><th>用户</th><th>union_id</th><th>角色</th><th>状态</th><th>创建</th><th>操作</th></tr></thead>
      <tbody>
        <tr v-for="u in users" :key="u.user_id">
          <td>{{ u.user_id }}</td>
          <td>{{ u.union_id }}</td>
          <td>
            <select v-model="u.role"><option>learner</option><option>editor</option><option>admin</option></select>
          </td>
          <td>{{ u.status }}</td>
          <td>{{ (u.created_at || '').slice(0, 10) }}</td>
          <td>
            <button @click="setRole(u)">改角色</button>
            <button v-if="u.status === 'active'" class="secondary" @click="setStatus(u, 'disable')">禁用</button>
            <button v-else class="secondary" @click="setStatus(u, 'enable')">启用</button>
            <input v-model="mergeTargets[u.user_id]" placeholder="目标用户" style="width:110px" />
            <button class="secondary" @click="merge(u)">合并</button>
            <button class="secondary" @click="removeData(u)">注销数据</button>
          </td>
        </tr>
      </tbody>
    </table>
  </div>
</template>
<script setup lang="ts">
import { onMounted, reactive, ref } from 'vue';
import { api } from '../api.js';

const users = ref<any[]>([]); const total = ref(0);
const roleFilter = ref(''); const statusFilter = ref('');
const newUid = ref(''); const newRole = ref('learner');
const error = ref(''); const msg = ref('');
const mergeTargets = reactive<Record<string, string>>({});

async function load() {
  error.value = '';
  const p: string[] = [];
  if (roleFilter.value) p.push(`role=${encodeURIComponent(roleFilter.value)}`);
  if (statusFilter.value) p.push(`status=${encodeURIComponent(statusFilter.value)}`);
  try {
    const r = await api.get<any>(`/api/users${p.length ? '?' + p.join('&') : ''}`);
    users.value = r.users; total.value = r.total;
  } catch (e: any) { error.value = e.message; }
}
async function register() {
  const uid = newUid.value.trim();
  if (!uid) { error.value = '请输入用户 ID'; return; }
  error.value = ''; msg.value = '';
  try {
    await api.post('/api/users/register', { union_id: uid, user_id: uid, role: newRole.value });
    msg.value = `已注册 ${uid}`; newUid.value = ''; await load();
  } catch (e: any) { error.value = e.message; }
}
async function setRole(u: any) {
  error.value = ''; msg.value = '';
  try { await api.put(`/api/users/${encodeURIComponent(u.user_id)}/role`, { role: u.role }); msg.value = '角色已更新'; await load(); } catch (e: any) { error.value = e.message; }
}
async function setStatus(u: any, action: 'disable' | 'enable') {
  error.value = ''; msg.value = '';
  try { await api.post(`/api/users/${encodeURIComponent(u.user_id)}/${action}`, {}); await load(); } catch (e: any) { error.value = e.message; }
}
async function merge(u: any) {
  const target = (mergeTargets[u.user_id] ?? '').trim();
  if (!target) { error.value = '请输入目标用户 ID'; return; }
  error.value = ''; msg.value = '';
  try { await api.post(`/api/users/${encodeURIComponent(u.user_id)}/merge`, { target_user_id: target }); msg.value = `已合并 ${u.user_id} → ${target}`; await load(); } catch (e: any) { error.value = e.message; }
}
async function removeData(u: any) {
  if (!window.confirm(`确认注销用户 ${u.user_id} 的学习数据？`)) return;
  error.value = ''; msg.value = '';
  try { await api.del(`/api/users/${encodeURIComponent(u.user_id)}/data`); msg.value = '已注销数据'; await load(); } catch (e: any) { error.value = e.message; }
}
onMounted(load);
</script>
