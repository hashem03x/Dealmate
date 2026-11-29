/* DealMate store badge — block editor UI. Plain script (no build step); the badge itself is rendered on
   the server (DealMate_Badge::render_block), so the editor preview shows exactly what visitors get. */
(function (wp) {
  var el = wp.element.createElement;
  var __ = wp.i18n.__;
  var InspectorControls = wp.blockEditor.InspectorControls;
  var useBlockProps = wp.blockEditor.useBlockProps;
  var PanelBody = wp.components.PanelBody;
  var SelectControl = wp.components.SelectControl;
  var ToggleControl = wp.components.ToggleControl;
  var ServerSideRender = wp.serverSideRender;

  wp.blocks.registerBlockType('dealmate/store-badge', {
    edit: function (props) {
      var a = props.attributes;
      return el(
        'div',
        useBlockProps(),
        el(
          InspectorControls,
          null,
          el(
            PanelBody,
            { title: __('Badge', 'dealmate') },
            el(SelectControl, {
              label: __('Style', 'dealmate'),
              value: a.style,
              options: [
                { label: __('Light', 'dealmate'), value: 'light' },
                { label: __('Dark', 'dealmate'), value: 'dark' },
                { label: __('DealMate green', 'dealmate'), value: 'brand' },
              ],
              onChange: function (v) { props.setAttributes({ style: v }); },
            }),
            el(ToggleControl, {
              label: __('Show description', 'dealmate'),
              checked: a.showText,
              onChange: function (v) { props.setAttributes({ showText: v }); },
            })
          )
        ),
        el(ServerSideRender, {
          block: 'dealmate/store-badge',
          attributes: a,
          EmptyResponsePlaceholder: function () {
            return el('p', { style: { padding: '12px', border: '1px dashed #c3c9c1', fontSize: '13px' } },
              __('The DealMate badge appears here once your store is connected and active on DealMate.', 'dealmate'));
          },
        })
      );
    },
    save: function () { return null; },
  });
})(window.wp);
