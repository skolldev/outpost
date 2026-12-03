package dev.outpost.build.mutation;

record SourcePath(String path) {

	static SourcePath under(String sourcesRoot, String repositoryPath) {
		return new SourcePath(repositoryPath.substring(sourcesRoot.length() + 1));
	}

	String packagePath() {
		int slash = path.lastIndexOf('/');
		return slash < 0 ? "" : path.substring(0, slash);
	}

	String fileName() {
		return path.substring(path.lastIndexOf('/') + 1);
	}

	String typeNamedAfterFile() {
		String fileName = fileName();
		return fileName.substring(0, fileName.length() - ".java".length());
	}

	String className(String typeName) {
		String packagePath = packagePath();
		return packagePath.isEmpty() ? typeName : packagePath.replace('/', '.') + "." + typeName;
	}

	SourcePath sibling(String typeName) {
		String packagePath = packagePath();
		return new SourcePath((packagePath.isEmpty() ? "" : packagePath + "/") + typeName + ".java");
	}

	@Override
	public String toString() {
		return path;
	}
}
