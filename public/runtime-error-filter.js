(function() {
        function isExtensionError(err, source) {
          var message = String((err && (err.message || err.reason?.message || err.reason || err)) || '');
          var src = String(source || (err && (err.filename || err.reason?.stack || err.stack)) || '');
          return (
            src.indexOf('chrome-extension://') !== -1 ||
            src.indexOf('moz-extension://') !== -1 ||
            src.indexOf('safari-web-extension://') !== -1 ||
            src.indexOf('inpage.js') !== -1 ||
            message.indexOf('MetaMask') !== -1 ||
            message.indexOf('Failed to connect to MetaMask') !== -1 ||
            message.indexOf('ethereum') !== -1
          );
        }

        window.addEventListener('error', function(event) {
          if (isExtensionError(event.error || event.message, event.filename)) {
            event.preventDefault();
            event.stopImmediatePropagation();
            return true;
          }
        }, true);

        window.addEventListener('unhandledrejection', function(event) {
          if (isExtensionError(event.reason)) {
            event.preventDefault();
            event.stopImmediatePropagation();
            return true;
          }
        }, true);
      })();
