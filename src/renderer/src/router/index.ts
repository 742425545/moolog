import { createRouter, createWebHashHistory } from 'vue-router'

/** 路由：列表页按报表类型复用同一视图；编辑页 id 为 new 表示新建 */
const router = createRouter({
  history: createWebHashHistory(),
  routes: [
    { path: '/', redirect: '/list/daily' },
    { path: '/list/:type', name: 'list', component: () => import('../views/ReportList.vue'), props: true },
    {
      path: '/edit/:type/:id',
      name: 'edit',
      component: () => import('../views/ReportEdit.vue'),
      props: true
    },
    { path: '/settings', name: 'settings', component: () => import('../views/SettingsView.vue') },
    { path: '/stats', name: 'stats', component: () => import('../views/StatsView.vue') }
  ]
})

export default router
