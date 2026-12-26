import { render } from 'preact';
import '../../assets/styles/tokens.css';
import '../../assets/styles/base.css';
import { PopupApp } from './PopupApp';

const root = document.getElementById('app');
if (root !== null) {
  render(<PopupApp />, root);
}
