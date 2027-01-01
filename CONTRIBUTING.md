# Contributing

Thanks for your interest in Rusty Build It.

- **Found a bug or have an idea?** Open an [issue](https://github.com/svdropout/rusty-build-it/issues).
  For a bug, say whether it's the website or the mod, which version, and what you did just before.
  Leave out API keys and anything else private: issues are public.
- **Found a security problem?** Don't open an issue. See [SECURITY.md](SECURITY.md).
- **Code changes** are limited to collaborators, so only they can open pull requests. The project
  is MIT licensed, so you're welcome to fork it and change your own copy.

## For collaborators

- Agree on new features in an issue before building them.
- The website and the mod have the same building tools. When you change one, check the other, and
  update [shared/FEATURES.md](shared/FEATURES.md).
- Run the tests and builds for what you changed. The commands are in [README.md](README.md).
- Never commit an API key or a passcode. Check your changes and the mod's jar before committing.
- Pushing `main` updates the live website, even for a docs change. Try website changes on the
  preview first by pushing them to `refactor`.
