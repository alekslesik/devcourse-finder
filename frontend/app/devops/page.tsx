import CourseOutline from '../course-outline';
import {socialMetadata} from '../../lib/social-metadata';

const description = 'Упакуйте приложение в контейнер, затем разверните его в кластере.';
export const metadata = socialMetadata('DevOps — DevCourseFinder', description, '/devops');

export default function DevOps() {
  return <main className="document">
    <h1>DevOps</h1>
    <p>{description}</p>
    <h2>Docker</h2>
    <p>Соберите образ приложения, запустите контейнер локально и настройте хранение данных между запусками.</p>
    <ul>
      <li><a href="/courses/stepik-294599">Docker для Python-проекта: простыми словами, шаг за шагом</a><CourseOutline id="stepik-294599"/></li>
      <li><a href="/courses/stepik-295285">Старт в бэкенде на Python: FastAPI, SQLAlchemy и Docker</a><CourseOutline id="stepik-295285"/></li>
      <li><a href="/courses/stepik-183363">Добрый, добрый Django + Docker с Сергеем Балакиревым</a><CourseOutline id="stepik-183363"/></li>
    </ul>
    <a href="https://docs.docker.com/get-started/workshop/">Практикум Docker на английском</a>
    <h2>Kubernetes</h2>
    <p>Создайте кластер, откройте доступ к приложению и научитесь менять количество запущенных копий.</p>
    <a href="https://kubernetes.io/ru/docs/tutorials/kubernetes-basics/">Основы Kubernetes на русском</a>
  </main>;
}
