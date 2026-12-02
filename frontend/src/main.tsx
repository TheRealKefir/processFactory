import { Component, useState, type ReactNode } from 'react';
import { useRegisterSW } from 'virtual:pwa-register/react';
import { createRoot } from 'react-dom/client';
import { createClientStores } from './store/clientStores';
import { analyzeSheet } from './engine/index';
import { App } from './App';
import './styles/app.css';
class ErrorBoundary extends Component<{children:ReactNode},{error:string}>{override state={error:''};static getDerivedStateFromError(error:Error){return{error:error.message};}override render(){return this.state.error?<main className="empty-state"><h1>Не удалось отобразить приложение</h1><p role="alert">{this.state.error}</p><p>Локальные данные сохранены. Перезагрузите страницу и повторите действие.</p><button onClick={()=>location.reload()}>Перезагрузить</button></main>:this.props.children;}}
function PwaUpdatePrompt({canApply}:{canApply:boolean}){const[error,setError]=useState('');const{needRefresh:[needRefresh,setNeedRefresh],updateServiceWorker}=useRegisterSW();return needRefresh?<aside className="pwa-update notice" role="status"><strong>Доступна новая версия</strong><p>Завершите ввод перед обновлением приложения.</p>{error?<p role="alert">{error}</p>:null}<div className="actions"><button disabled={!canApply} onClick={()=>void updateServiceWorker(true).catch(caught=>setError(caught instanceof Error?caught.message:'Не удалось обновить приложение.'))}>Обновить</button><button onClick={()=>setNeedRefresh(false)}>Позже</button></div></aside>:null;}
function Workspace({stores}:{stores:Awaited<ReturnType<typeof createClientStores>>}){const[reloadSafe,setReloadSafe]=useState(true);return <><App stores={stores} onReloadSafetyChange={setReloadSafe}/><PwaUpdatePrompt canApply={reloadSafe}/></>;}
async function start(){const root=createRoot(document.getElementById('root')!);try{const stores=await createClientStores({analyzeSheet});if(localStorage.getItem('pf_guest')==='1')await stores.useAuthStore.getState().enterGuest();else await stores.useAuthStore.getState().restoreSession();root.render(<ErrorBoundary><Workspace stores={stores}/></ErrorBoundary>);}catch(error){root.render(<main className="empty-state"><h1>Не удалось открыть локальное хранилище</h1><p>{error instanceof Error?error.message:'Проверьте доступ к хранилищу браузера.'}</p><button onClick={()=>location.reload()}>Повторить</button></main>);}}
void start();
