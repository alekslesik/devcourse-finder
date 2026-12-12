'use client';
import CatalogReturn from './catalog-return';
import {usePathname} from 'next/navigation';
export default function SiteNavigation() {
  const path=usePathname();
  return <nav className="siteNav" aria-label="Основная навигация">
    {path.startsWith('/courses/')?<CatalogReturn label="Каталог" current/>:<a href="/courses" aria-current={path==='/'||path==='/courses'?'page':undefined}>Каталог</a>}
    <a href="/ai" aria-current={path==='/ai'?'page':undefined}>AI</a>
    <a href="/devops" aria-current={path==='/devops'?'page':undefined}>DevOps</a>
    <a href="/about" aria-current={path==='/about'?'page':undefined}>О сервисе</a>
  </nav>;
}
