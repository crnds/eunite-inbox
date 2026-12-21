import { h, toast } from '../public/js/util.js';
import { receiveAnswer, receiveNew, reset, skipDays } from './server.js';

const openId = () => Number(location.hash.split('/')[2]) || null;

document.getElementById('demo-bar').append(
  h('p', {}, h('strong', {}, 'Demo'), ' Sample mail only. Nothing is sent or saved.'),
  h('div', {},
    h('button', { type: 'button', onclick: () => toast(`New mail from ${receiveNew()}. It went to New.`) }, 'New client mail'),
    h('button', { type: 'button', onclick: () => {
      const name = receiveAnswer(openId());
      toast(name ? `${name} wrote again. The conversation is back in Waiting.` : 'No answered conversation yet. Reply to a client first.');
    } }, 'Client writes back'),
    h('button', { type: 'button', onclick: () => {
      const closed = skipDays(15);
      toast(closed ? `15 days passed. ${closed} answered conversation${closed === 1 ? '' : 's'} moved to Done.` : '15 days passed. No answered conversation was open.');
    } }, 'Skip 15 days'),
    h('button', { type: 'button', onclick: () => { reset(); sessionStorage.clear(); location.hash = ''; location.reload(); } }, 'Start over')));
