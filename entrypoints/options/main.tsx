import { render } from 'preact';
import '../../assets/styles/tokens.css';
import '../../assets/styles/base.css';
import { OptionsApp } from './OptionsApp';

const root = document.getElementById('app');
if (root !== null) {
  render(<OptionsApp />, root);
}
