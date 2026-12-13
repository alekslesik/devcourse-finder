import CourseOutline from '../course-outline';
import {socialMetadata} from '../../lib/social-metadata';

const description = 'Начните с небольшого приложения или изучите, как устроены языковые модели.';
export const metadata = socialMetadata('AI — DevCourseFinder', description, '/ai');

export default function AI() {
  return <main className="document">
    <h1>AI</h1>
    <p>{description}</p>
    <h2>Вайб-кодинг</h2>
    <p>Попробуйте собрать планировщик задач с AI-ассистентом. Опишите, как добавить задачу, проверьте результат в браузере и попросите сохранить список после перезагрузки страницы.</p>
    <ul>
      <li><a href="/courses/stepik-259219">Вайбкодинг: задизайни и продай сайт за 3 часа | Lovable</a><CourseOutline id="stepik-259219"/></li>
    </ul>
    <a href="https://docs.github.com/en/copilot">Руководство по GitHub Copilot на английском</a>
    <h2>Генеративный AI</h2>
    <p>Узнайте, как формулировать запросы к модели, подключать её к приложению и создавать чат-ботов.</p>
    <ul>
      <li><a href="/courses/stepik-262955">LLM для Python-разработчиков: от RAG до агентов</a><CourseOutline id="stepik-262955"/></li>
      <li><a href="/courses/stepik-241341">LangChain/LangGraph — Создание AI Агентов на Python + RAG + MCP</a><CourseOutline id="stepik-241341"/></li>
      <li><a href="/courses/stepik-297867">ИИ-агенты своими руками: от чат-бота до автоматизации бизнеса</a><CourseOutline id="stepik-297867"/></li>
    </ul>
    <a href="https://github.com/microsoft/generative-ai-for-beginners">Курс Microsoft для начинающих на английском</a>
    <h2>Нейронные сети</h2>
    <ul>
      <li><a href="/courses/stepik-241477">Искусственный интеллект: нейронные сети и глубокое обучение</a><CourseOutline id="stepik-241477"/></li>
    </ul>
  </main>;
}
