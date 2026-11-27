import { injectable, inject } from '@theia/core/shared/inversify';
import * as React from 'react';
import { AboutDialog, AboutDialogProps } from '@theia/core/lib/browser/about-dialog';

/**
 * ZeuIDE-branded About dialog. Extends Theia's stock AboutDialog to credit the
 * developer and owner of the project.
 */
@injectable()
export class ZeuIDEAboutDialog extends AboutDialog {
    constructor(@inject(AboutDialogProps) props: AboutDialogProps) {
        super(props);
    }

    renderHeader(): React.ReactNode {
        return React.createElement(
            React.Fragment,
            null,
            super.renderHeader(),
            React.createElement('p', { style: { marginTop: '12px', fontWeight: 600 } }, 'Developer & Owner: Polyt'),
        );
    }
}
