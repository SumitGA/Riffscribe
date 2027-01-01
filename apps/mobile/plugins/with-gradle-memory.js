// R8 (TD-54) runs inside the Gradle daemon and needs more than the 2 GB heap Expo's template
// gives it: with 2 GB the release build fails with "R8: java.lang.OutOfMemoryError: Java heap
// space". This raises the daemon's heap in the generated android/gradle.properties (android/ is
// generated, so it can't be edited by hand). Android only; debug builds don't run R8 but don't
// mind the larger limit.
const { withGradleProperties } = require('expo/config-plugins');

const JVM_ARGS = '-Xmx4096m -XX:MaxMetaspaceSize=1024m';

module.exports = function withGradleMemory(config) {
  return withGradleProperties(config, (c) => {
    c.modResults = c.modResults.filter(
      (item) => !(item.type === 'property' && item.key === 'org.gradle.jvmargs'),
    );
    c.modResults.push({ type: 'property', key: 'org.gradle.jvmargs', value: JVM_ARGS });
    return c;
  });
};
