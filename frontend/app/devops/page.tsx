import Finder from '../finder';
import {socialMetadata} from '../../lib/social-metadata';

export const metadata = socialMetadata('DevOps — DevCourseFinder', 'Сравните курсы по Docker, Kubernetes, автоматизации сборки и развёртывания.', '/devops');

export default function Page() {
  return <Finder initialTrack="devops"/>;
}
