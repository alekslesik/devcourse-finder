'use client';
import {useEffect,useState,useRef} from 'react';
import type {Response,ComparisonItem} from '../lib/catalog';
import Modal from './modal';
import ComparisonTable from './comparison-table';
import CourseCard from './course-card';
import AdvancedFilters from './advanced-filters';
import LanguageIcon from './language-icon';
import ResultState from './result-state';
import {rememberCatalog,takeCatalogRestore} from '../lib/catalog-navigation';
import {recordEvent as event} from '../lib/analytics';
const unavailableMessage='Каталог временно недоступен. Попробуйте ещё раз.';
class SearchError extends Error {}
const tracks:Record<string,string>={ai:'AI',devops:'DevOps','vibe-coding':'Вайб-кодинг'};
const languages:Record<string,string>={python:'Python',javascript:'JavaScript',java:'Java',go:'Go'};
const experience:Record<string,string>={none:'Начинаю с нуля',basics:'Знаю основы',projects:'Пишу свои проекты',working:'Работаю разработчиком',switch:'Перехожу с другого языка'};
const goals:Record<string,string>={try:'Попробовать программирование',job:'Подготовиться к первой работе',switch:'Сменить язык / направление',deepen:'Углубить знания'};
const directions:Record<string,string>={basics:'Основы',backend:'Backend',frontend:'Frontend',fullstack:'Fullstack',automation:'Автоматизация',data:'Данные и машинное обучение',algorithms:'Алгоритмы',testing:'Тестирование',games:'Разработка игр'};
function Select({label,name,values,defaultValue,counts,recommendedCounts}:{label:string;name:string;values:Record<string,string>;defaultValue?:string;counts?:Record<string,number>;recommendedCounts?:Record<string,number>}){return <label><span className="selectLabel">{label}</span><select name={name} defaultValue={defaultValue||''}><option value="">Не важно</option>{Object.entries(values).map(([v,t])=><option value={v} key={v}>{t}{counts ? ` · ${(counts[v]??0)+(recommendedCounts?.[v]??0)}` : ''}</option>)}</select></label>}
const searchParameterNames=new Set(['language','track','max_months','direction','experience','goal','support','schedule','sort','budget','min','max','hours','page','page_size']);
const defaultSort='recent',defaultPageSize=18;
const urlParameterNames=new Set([...searchParameterNames,'compare']);
function canonicalParams(source:URLSearchParams){const result=new URLSearchParams();source.forEach((value,key)=>{if(key==='sort'&&value==='discovery')value=defaultSort;if(key==='budget'&&value!=='free')return;if(!urlParameterNames.has(key)||!value||key==='sort'&&value===defaultSort||key==='page'&&value==='1'||key==='page_size'&&value===String(defaultPageSize)||value==='false')return;result.set(key,value)});if(result.get('budget')==='free'){result.delete('min');result.delete('max');}return result}
function searchParams(source:URLSearchParams){const result=new URLSearchParams();source.forEach((value,key)=>{if(searchParameterNames.has(key))result.set(key,value)});return result}
function formParams(form:HTMLFormElement){const p=new URLSearchParams(),values=new FormData(form);values.forEach((value,key)=>{if(value)p.set(key,key==='min'||key==='max'?String(Math.round(Number(value)*100)):String(value));});return canonicalParams(p);}
function resultAnnouncement(data:Response){if(data.recommended_total)return `${countLabel(data.confirmed_total??0)} с подтверждёнными условиями. ${countLabel(data.recommended_total)} по оценке ИИ. ${countLabel(data.unverified_total??0)} с неполными данными.`;const confirmed=data.confirmed_total??data.total,unknown=data.unverified_total??0;return unknown?countLabel(confirmed)+' с подтверждёнными условиями. '+countLabel(unknown)+' с неполными данными.':confirmed?countLabel(confirmed)+' в результатах поиска.':'';}
function countLabel(n:number){const tail=n%100, digit=n%10;return `${n} ${tail>=11&&tail<=14?'программ':digit===1?'программа':digit>=2&&digit<=4?'программы':'программ'}`}
const filterLabels:Record<string,string>={track:'Тема',max_months:'Длительность',language:'Язык',direction:'Направление',experience:'Опыт',goal:'Цель',support:'Поддержка',schedule:'Расписание',budget:'Цена',min:'От',max:'До',hours:'Часов в неделю'};
function filterValue(key:string,value:string){
 if(key==='max_months')return 'до '+value+' мес.';
 if(key==='min'||key==='max')return new Intl.NumberFormat('ru-RU').format(Number(value)/100)+' ₽';
 const values:Record<string,Record<string,string>>={track:tracks,language:languages,experience,goal:goals,direction:directions,budget:{free:'Бесплатно',paid:'Платно'},support:{self:'Самостоятельно',review:'Проверка заданий',mentor:'Наставник'},schedule:{flexible:'В своём темпе',scheduled:'По расписанию'}};
 return values[key]?.[value]||(value==='true'?'Да':value);
}
export default function Finder({resultsPath='/courses',initialTrack=''}:{resultsPath?:string;initialTrack?:'ai'|'devops'|''}){
 const [formRevision,setFormRevision]=useState(0);
 const formRef=useRef<HTMLFormElement>(null);
 const [draftTrack,setDraftTrack]=useState<string>(initialTrack);
 const [draftLanguage,setDraftLanguage]=useState('');
 const [freeOnly,setFreeOnly]=useState(false),[draftMin,setDraftMin]=useState(''),[draftMax,setDraftMax]=useState('');
 function syncPriceDraft(p:URLSearchParams){setFreeOnly(p.get('budget')==='free');if(p.get('budget')!=='free'){setDraftMin(p.has('min')?String(Number(p.get('min'))/100):'');setDraftMax(p.has('max')?String(Number(p.get('max'))/100):'');}}
 const [params,setParams]=useState<URLSearchParams|null>(null),[data,setData]=useState<Response|null>(null),[error,setError]=useState(''),[loading,setLoading]=useState(true),[retry,setRetry]=useState(0);
 const [announcement,setAnnouncement]=useState('');
 const [selected,setSelected]=useState<string[]>([]),[compare,setCompare]=useState<ComparisonItem[]|null>(null),[compareOpen,setCompareOpen]=useState(false),[modalError,setModalError]=useState(''),[notice,setNotice]=useState('');
 useEffect(()=>{const read=()=>{const raw=new URLSearchParams(location.search);
 const routeTrack=location.pathname==='/ai'?'ai':location.pathname==='/devops'?'devops':'';
 if(routeTrack)raw.delete('track');
 const p=canonicalParams(raw),query=p.toString();
 if(routeTrack)p.set('track',routeTrack);
 if(location.search.slice(1)!==query)history.replaceState(null,'',location.pathname+(query?'?'+query:''));setParams(p);setFormRevision(v=>v+1);setDraftTrack(p.get('track')||'');setDraftLanguage(p.get('language')||'');syncPriceDraft(p);if(p.has('compare'))setSelected([...new Set((p.get('compare')||'').split(',').filter(Boolean))].slice(0,3));setCompareOpen(p.has('compare'))};read();window.addEventListener('popstate',read);return()=>window.removeEventListener('popstate',read)},[]);
 useEffect(()=>{
  if(!params)return;
  // The normal recent sort automatically interleaves the fresh per-school queues.
  // Discovery is an internal API strategy, not a separate website sort choice.
  const ctrl=new AbortController(),requestParams=searchParams(params);if(!requestParams.has('sort')||requestParams.get('sort')===defaultSort)requestParams.set('sort','discovery');if(!requestParams.has('page_size'))requestParams.set('page_size',String(defaultPageSize));requestParams.set('diagnostics','true');requestParams.set('include_unknown_profiles','true');requestParams.set('include_recommendations','true');const query=requestParams.toString();
  setLoading(true);setError('');setAnnouncement('');
  fetch('/api/v1/courses'+(query?'?'+query:''),{signal:ctrl.signal}).then(async r=>{
   if(!r.ok)throw new SearchError(r.status===400?'Проверьте параметры поиска или сбросьте фильтры.':'Каталог временно недоступен. Попробуйте ещё раз.');
   const data=await r.json();
   if(!Array.isArray(data.items)||typeof data.total!=='number')throw new SearchError(unavailableMessage);
   return data;
  }).then((d:Response)=>{
   // Transport may already have completed when cleanup aborts this search.
   // Ignore queued results and analytics as well as late failures.
   if(ctrl.signal.aborted)return;
   setData(d);setAnnouncement(focusResults.current?'':resultAnnouncement(d));event(d.total?'search':'empty',{language:params.get('language')||'',goal:params.get('goal')||'',total:d.total});
  }).catch(e=>{if(!ctrl.signal.aborted)setError(e instanceof SearchError?e.message:unavailableMessage)}).finally(()=>{if(!ctrl.signal.aborted)setLoading(false)});
  return()=>ctrl.abort();
 },[params,retry]);
 useEffect(()=>{if(!compareOpen)return;const ctrl=new AbortController();setCompare(null);setModalError('');fetch('/api/v1/compare?offer_ids='+selected.join(','),{signal:ctrl.signal}).then(r=>{if(!r.ok)throw Error('Не удалось загрузить сравнение');return r.json()}).then((items:ComparisonItem[])=>{if(ctrl.signal.aborted)return;setCompare(items);const available=items.filter(item=>!item.unavailable).length;if(available)event('compare',{total:available});}).catch(()=>{if(!ctrl.signal.aborted)setModalError('Не удалось загрузить сравнение. Попробуйте открыть его ещё раз.')});return()=>ctrl.abort()},[compareOpen,selected]);
 function navigate(raw:URLSearchParams,preserveDraft=false,moveFocus=false){focusResults.current=moveFocus;const p=canonicalParams(raw),query=p.toString();history.pushState(null,'',resultsPath+(query?'?'+query:''));setParams(p);if(!preserveDraft){setFormRevision(v=>v+1);setDraftTrack(p.get('track')||'');setDraftLanguage(p.get('language')||'');syncPriceDraft(p)}}
 function search(e:React.FormEvent<HTMLFormElement>){e.preventDefault();const form=e.currentTarget,f=new FormData(form);const min=String(f.get('min')||''),max=String(f.get('max')||'');if(min&&max&&Number(min)>Number(max)){const input=form.elements.namedItem('max') as HTMLInputElement;input.setCustomValidity('Максимальный бюджет должен быть не меньше минимального.');input.reportValidity();return;}navigate(formParams(form),false,true)}
 function removeFilter(key:string){const p=new URLSearchParams(params||'');p.delete(key);p.delete('page');const form=formRef.current;if(form){const current=formParams(form);if(current.get(key)===(params?.get(key)||null)){const control=form.elements.namedItem(key);if(control instanceof RadioNodeList){control.value='';if(key==='language')setDraftLanguage('');if(key==='track')setDraftTrack('');}else if(control instanceof HTMLInputElement){if(control.type==='checkbox'){control.checked=false;if(key==='budget')setFreeOnly(false);}else{control.value='';if(key==='min')setDraftMin('');if(key==='max')setDraftMax('');}control.setCustomValidity('');}else if(control instanceof HTMLSelectElement)control.value='';}}navigate(p,true);}
 function chooseTrack(e:React.MouseEvent<HTMLAnchorElement>,track:string){
  const form=formRef.current;
  if(!form||e.metaKey||e.ctrlKey||e.shiftKey||e.altKey||e.button!==0)return;
  e.preventDefault();
  const radio=form.querySelector<HTMLInputElement>('input[name="track"][value="'+track+'"]');
  radio?.click();
  form.requestSubmit();
 }
 function chooseLanguage(key:string){focusResults.current=false;const form=formRef.current;if(!form)return;const control=form.elements.namedItem('language');if(control instanceof RadioNodeList)control.value=key;setDraftLanguage(key);document.getElementById('catalog-filters')?.scrollIntoView({behavior:matchMedia('(prefers-reduced-motion: reduce)').matches?'instant':'smooth'});}
 function updateSelection(ids:string[]){setSelected(ids);try{localStorage.setItem('devcourse-offers',JSON.stringify(ids))}catch{}}
 function toggle(id:string){setNotice('');if(selected.includes(id)){updateSelection(selected.filter(x=>x!==id));return;}if(selected.length===3){setNotice('В сравнении уже 3 тарифа. Уберите один, чтобы добавить новый.');return;}updateSelection([...selected,id])}
 function removeComparison(id:string){const ids=selected.filter(x=>x!==id);updateSelection(ids);if(!ids.length){close();return;}const p=new URLSearchParams(location.search);p.set('compare',ids.join(','));history.replaceState(null,'',location.pathname+'?'+p);}
 function showCompare(){rememberCatalog();try{localStorage.setItem('devcourse-offers',JSON.stringify(selected))}catch{};location.assign('/compare?offers='+selected.map(encodeURIComponent).join(','))}
 function close(){setCompareOpen(false);setModalError('');const p=new URLSearchParams(params||'');p.delete('compare');history.replaceState(null,'',location.pathname+(p.toString()?'?'+p:''));setParams(p)}
 useEffect(()=>{if(new URLSearchParams(location.search).has('compare'))return;try{const saved=JSON.parse(localStorage.getItem('devcourse-offers')||'[]');if(Array.isArray(saved))setSelected([...new Set(saved.filter((v:unknown):v is string=>typeof v==='string'))].slice(0,3))}catch{}},[]);
 const searchButton=useRef<HTMLButtonElement>(null);
 const resultHeading=useRef<HTMLHeadingElement>(null), focusResults=useRef(false);
 useEffect(()=>{if(!loading&&focusResults.current){focusResults.current=false;resultHeading.current?.focus({preventScroll:true});resultHeading.current?.scrollIntoView({block:'start',behavior:matchMedia('(prefers-reduced-motion: reduce)').matches?'instant':'smooth'});}},[loading,data,error]);
 const restoredPosition=useRef(false);
 useEffect(()=>{const remember=(e:MouseEvent)=>{const anchor=(e.target as Element)?.closest('a');if(anchor){const url=new URL(anchor.href,location.origin);if(url.origin===location.origin&&(url.pathname.startsWith('/courses/')||url.pathname==='/compare'))rememberCatalog();}};document.addEventListener('click',remember,true);window.addEventListener('pagehide',rememberCatalog);return()=>{document.removeEventListener('click',remember,true);window.removeEventListener('pagehide',rememberCatalog);};},[]);
 useEffect(()=>{if(loading||error||!data||restoredPosition.current)return;restoredPosition.current=true;const context=takeCatalogRestore();if(context){let active=true;document.fonts.ready.then(()=>requestAnimationFrame(()=>{if(active)window.scrollTo({top:context.scrollY,behavior:'instant'});}));return()=>{active=false;};}},[loading,error,data]);
 const items=data?.items||[],page=data?.page||1;
 const confirmedItems=items.filter(i=>i.profile_match!=="unverified"&&i.profile_match!=="recommended"),recommendedItems=items.filter(i=>i.profile_match==="recommended"),unverifiedItems=items.filter(i=>i.profile_match==="unverified");
 const confirmedTotal=data?.confirmed_total??data?.total??0,recommendedTotal=data?.recommended_total??0;
 const hasProfileFilters=['experience','goal','direction'].some(k=>params?.has(k));
 const counts=!loading&&!error?data?.diagnostics:undefined;
 const activeTrack=params?params.get('track')||'':initialTrack;
 const trackTitle=Object.hasOwn(tracks,activeTrack)?tracks[activeTrack]:'';
 const hasFilters=Array.from(params?.keys()||[]).some(key=>!['sort','page','page_size','compare'].includes(key));
 return <>
 <main><section className="intro glassHero"><div className="heroCopy"><h1>{trackTitle?<>Курсы <span>{trackTitle}</span></>:<>Найди свой <span>курс программирования</span></>}</h1><p>Подберите обучение по опыту, цели и бюджету. Сравнивайте полную стоимость конкретных тарифов.</p></div><div className="languageScene" role="group" aria-label="Выберите язык или направление"><span className="sceneCaption">Выберите язык или направление</span>{Object.entries(languages).map(([key,name])=><button key={key} data-language={key} type="button" aria-pressed={draftLanguage===key} onClick={()=>chooseLanguage(key)}><LanguageIcon language={key}/><span>{name}</span><svg className="languageSelected" aria-hidden="true" viewBox="0 0 24 24"><path d="m6 12 4 4 8-8"/></svg></button>)}
 <a href="/ai" className="topicTile" onClick={e=>chooseTrack(e,'ai')} aria-current={draftTrack==='ai'||draftTrack==='vibe-coding'?'true':undefined}><img src="/languages/ai.svg" width="42" height="42" alt=""/>AI</a>
 <a href="/devops" className="topicTile" onClick={e=>chooseTrack(e,'devops')} aria-current={draftTrack==='devops'?'true':undefined}><img src="/languages/devops.svg" width="60" height="40" alt=""/>DevOps</a>
 </div></section>
 <div className="workspace"><aside id="catalog-filters" aria-label="Ваш маршрут"><div className="filterTitle"><h2>Ваш маршрут</h2><button className="textButton" onClick={()=>navigate(new URLSearchParams())}>Сбросить</button></div>
 {params&&<form className="routeForm" ref={formRef} key={formRevision} onSubmit={search} onInvalidCapture={e=>{const input=e.target as HTMLInputElement,details=input.closest('details');if(details){details.open=true;requestAnimationFrame(()=>{if(input.isConnected)input.focus();});}}} onChange={e=>{focusResults.current=false;const form=e.currentTarget;const input=form.elements.namedItem('max') as HTMLInputElement;input.setCustomValidity('');setDraftLanguage(String(new FormData(form).get('language')||''))}}>
 <fieldset><legend className="visuallyHidden">Тема курса</legend><div className="languageGrid">
 {Object.entries({'':'Все темы',...tracks}).map(([key,title])=><label key={key} className="languageChoice"><input type="radio" name="track" value={key} checked={draftTrack===key} onChange={()=>setDraftTrack(key)}/><span>{title}</span></label>)}
 </div></fieldset>
 <fieldset><legend className="visuallyHidden">Язык разработки</legend><div className="languageGrid"><label className="languageChoice"><input type="radio" name="language" value="" checked={!draftLanguage} onChange={()=>setDraftLanguage('')}/><span>Все языки</span></label>{Object.entries(languages).map(([k,v])=><label className="languageChoice" key={k} data-language={k}><input type="radio" name="language" value={k} checked={draftLanguage===k} onChange={()=>setDraftLanguage(k)}/><span>{v}</span></label>)}</div></fieldset>
 <Select label="Текущий опыт" name="experience" values={experience} counts={counts?.experience.counts} recommendedCounts={counts?.experience.recommended_counts} defaultValue={params.get('experience')||''}/>
 <Select label="Ваша цель" name="goal" values={goals} counts={counts?.goal.counts} recommendedCounts={counts?.goal.recommended_counts} defaultValue={params.get('goal')||''}/>
 <div className="priceFilter" role="group" aria-labelledby="price-filter-label">
 <div className="priceFilterHeader"><span id="price-filter-label">Цена, ₽</span><label className="checkbox freeOnly"><input type="checkbox" name="budget" value="free" checked={freeOnly} onChange={e=>setFreeOnly(e.target.checked)}/>Бесплатно</label></div>
 <div className="priceInputs"><label><span className="visuallyHidden">От, ₽</span><input name="min" type="number" min="0" max="100000000" placeholder="От" value={draftMin} disabled={freeOnly} onChange={e=>setDraftMin(e.target.value)}/></label><label><span className="visuallyHidden">До, ₽</span><input name="max" type="number" min="0" max="100000000" placeholder="До" value={draftMax} disabled={freeOnly} onChange={e=>setDraftMax(e.target.value)}/></label></div><small className="budgetNote">Полная стоимость обучения, не платёж в месяц.</small></div>
 <AdvancedFilters initialOpen={['direction','support','schedule','hours','max_months'].some(key=>params.has(key))}><Select label="Направление" name="direction" values={directions} counts={counts?.direction.counts} recommendedCounts={counts?.direction.recommended_counts} defaultValue={params.get('direction')||''}/><Select label="Обратная связь" name="support" values={{self:'Самостоятельно',review:'Проверка заданий',mentor:'Наставник'}} defaultValue={params.get('support')||''}/><Select label="Расписание" name="schedule" values={{flexible:'В своём темпе',scheduled:'По расписанию'}} defaultValue={params.get('schedule')||''}/><label>Часов в неделю, не больше<input name="hours" placeholder="Без лимита" type="number" min="1" max="168" defaultValue={params.get('hours')||''}/></label><label>Длительность, до (мес.)<input name="max_months" placeholder="Без лимита" type="number" min="1" max="120" defaultValue={params.get('max_months')||''}/></label></AdvancedFilters>
 <input type="hidden" name="page_size" value={params.get('page_size')||String(defaultPageSize)}/><input type="hidden" name="sort" value={params.get('sort')||defaultSort}/><button ref={searchButton} className="primary searchButton" type="submit">Найти обучение <span>→</span></button></form>}</aside>
 <div className="srOnly" role="status" aria-live="polite" aria-atomic="true">{announcement}</div>
 <section id="catalog" className="results" aria-label="Результаты поиска" aria-busy={loading}><div className="resultsHeading"><div className="resultTitle"><div className="eyebrow">КАТАЛОГ ОБУЧЕНИЯ</div><h2 ref={resultHeading} tabIndex={-1} className="resultHeading">{loading?'Ищем подходящие программы…':error?'Поиск недоступен':confirmedTotal?countLabel(confirmedTotal)+(hasProfileFilters?' с подтверждёнными условиями':hasFilters?' по вашим условиям':' в каталоге'):recommendedTotal?countLabel(recommendedTotal)+' по оценке ИИ':hasProfileFilters?'Подтверждённых совпадений нет':hasFilters?'Пока без совпадений':'Каталог пока пуст'}</h2></div>
 <div className="filterChips" role="group" aria-label="Применённые фильтры">{Array.from(params?.entries()||[]).filter(([key])=>key in filterLabels).map(([key,value])=><button className="filterChip" key={key} aria-label={"Убрать фильтр: "+filterLabels[key]} onClick={()=>removeFilter(key)}>{filterLabels[key]}: {filterValue(key,value)} <span aria-hidden="true">×</span></button>)}</div>
 <div className="sort"><select aria-label="Сортировка" value={params?.get('sort')||defaultSort} onChange={e=>{const p=new URLSearchParams(params||'');p.set('sort',e.target.value);p.delete('page');navigate(p,true)}}><option value="recent">Сначала свежие данные</option><option value="price_asc">Сначала дешевле</option><option value="price_desc">Сначала дороже</option><option value="duration">Сначала короче</option></select></div></div>

 {!loading&&!error&&recommendedTotal>0&&confirmedTotal>0&&<p className="matchSummary">Ещё {countLabel(recommendedTotal)} могут подойти по оценке ИИ — они идут после подтверждённых совпадений.</p>}
 {items.some(i=>i.course.demo)&&<div className="demoBanner"><strong>Демонстрационный каталог.</strong> Названия и цены — примеры для проверки сайта, не реальные предложения школ.</div>}
 {notice&&<div role="status" className="demoBanner">{notice}</div>}
 {loading?<div className="skeletons" role="status" aria-label="Загрузка">{[1,2,3].map(n=><div key={n} className="skeleton"/>)}</div>:error?<ResultState kind="error" message={error} onRetry={()=>setRetry(x=>x+1)} onReset={hasFilters?()=>navigate(new URLSearchParams()):undefined}/>:!items.length?<ResultState kind={hasFilters?"filtered":"empty"} onRetry={()=>setRetry(x=>x+1)} onReset={()=>navigate(new URLSearchParams())}/>:<><div className="cards">{confirmedItems.map(i=><CourseCard key={i.offer.id} i={i} selected={selected.includes(i.offer.id)} onToggle={toggle}/>)}</div>{recommendedItems.length>0&&<section className="recommendedResults" aria-labelledby="recommended-heading"><h3 id="recommended-heading">Могут подойти по оценке ИИ</h3><p>Оценка по программе курса помогает найти варианты, но не подтверждает требования школы и не обещает трудоустройство. В карточке можно посмотреть основание.</p><div className="cards">{recommendedItems.map(i=><CourseCard key={i.offer.id} i={i} selected={selected.includes(i.offer.id)} onToggle={toggle}/>)}</div></section>}{unverifiedItems.length>0&&<section className="unverifiedResults" aria-labelledby="unverified-heading"><h3 id="unverified-heading">Условия нужно уточнить</h3><p>Для этих курсов не хватает данных по выбранным критериям. Недостающие сведения указаны в карточках; это не подтверждённые совпадения.</p><div className="cards">{unverifiedItems.map(i=><CourseCard key={i.offer.id} i={i} selected={selected.includes(i.offer.id)} onToggle={toggle}/>)}</div></section>}</>}
 {!loading&&!error&&data&&data.total>data.page_size&&<nav className="pagination" aria-label="Страницы"><button disabled={page===1} onClick={()=>{const p=new URLSearchParams(params||'');p.set('page',String(page-1));navigate(p,true)}}>← Назад</button><span>{page} / {Math.ceil(data.total/data.page_size)}</span><button disabled={page*data.page_size>=data.total} onClick={()=>{const p=new URLSearchParams(params||'');p.set('page',String(page+1));navigate(p,true)}}>Далее →</button></nav>}
 </section></div>
 <section id="how" className="how"><div><div className="eyebrow">ПОНЯТНЫЙ ВЫБОР</div><h2>Условия важнее<br/><span>обещаний.</span></h2></div><p>Мы сравниваем конкретные тарифы и полную стоимость. Если цена устарела или неизвестна, показываем это явно и не включаем программу в поиск с ограничением бюджета. Переход и запись — на сайте источника. Каталог не гарантирует трудоустройство.</p></section></main>
 {selected.length>0&&!compareOpen&&<div className="compareBar"><span><strong>{selected.length} из 3</strong> тарифов для сравнения</span><button className="primary" onClick={showCompare}>Сравнить →</button><button className="textButton" onClick={()=>updateSelection([])}>Очистить</button></div>}
 {(compareOpen||modalError)&&<Modal label="Сравнение тарифов" onClose={close} fallbackFocus={searchButton}>
 {modalError?<p role="alert">{modalError}</p>:<><div className="eyebrow">ВАШ КОРОТКИЙ СПИСОК</div><h2>Сравнение тарифов</h2><p>Одинаковые критерии — осознанный выбор. Ссылка на эту страницу сохраняет сравнение.</p>{!compare?<p role="status">Загрузка…</p>:<ComparisonTable items={compare} ids={selected} onRemove={removeComparison}/>}</>}
 </Modal>}</>
}
